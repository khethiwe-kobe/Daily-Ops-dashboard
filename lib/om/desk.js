import { q } from '../db'
import { ensureInnaderm } from '../innaderm/db'
import { ensureCs } from '../innaderm/cs'
import { monthlyKpi } from '../innaderm/kpi'
import * as shopify from '../innaderm/shopify'

const OPEN = ['UNFULFILLED', 'PARTIALLY_FULFILLED', 'IN_PROGRESS', 'ON_HOLD', 'SCHEDULED', 'PENDING_FULFILLMENT', 'OPEN']
const storeHandle = () => String(shopify.store()).replace('.myshopify.com', '')
export const orderSearchLink = (name) => `https://admin.shopify.com/store/${storeHandle()}/orders?query=${encodeURIComponent(String(name || '').replace(/^#/, ''))}`
export const orderLink = (id) => `https://admin.shopify.com/store/${storeHandle()}/orders/${id}`
const hrs = (d) => (d ? Math.round((Date.now() - new Date(d).getTime()) / 36e5) : null)

// Fulfilment watch from the synced Shopify orders: new orders, anything paid
// more than 24h ago with no tracking, and parcels that stopped moving.
export async function fulfilmentWatch() {
  await ensureInnaderm()
  const recent = await q(`SELECT id, name, created_at, financial, fulfill_status, total, units, is_recurring, is_subscription,
      first_fulfilled_at, delivered_at, display, tracking_company, tracking_number, country
    FROM inn_orders WHERE created_at >= now() - interval '48 hours' AND cancelled_at IS NULL ORDER BY created_at DESC LIMIT 120`)
  const noTracking = await q(`SELECT id, name, created_at, financial, fulfill_status, units, first_fulfilled_at, tracking_number
    FROM inn_orders WHERE cancelled_at IS NULL AND created_at < now() - interval '24 hours' AND created_at >= now() - interval '60 days'
      AND (financial IS NULL OR financial NOT IN ('REFUNDED','VOIDED'))
      AND (first_fulfilled_at IS NULL AND fulfill_status = ANY($1) OR first_fulfilled_at IS NOT NULL AND tracking_number IS NULL AND delivered_at IS NULL)
    ORDER BY created_at ASC LIMIT 200`, [OPEN])
  const stuck = await q(`SELECT id, name, created_at, first_fulfilled_at, display, tracking_company, tracking_number, country
    FROM inn_orders WHERE cancelled_at IS NULL AND delivered_at IS NULL AND first_fulfilled_at IS NOT NULL
      AND first_fulfilled_at < now() - interval '15 days' AND first_fulfilled_at >= now() - interval '60 days'
    ORDER BY first_fulfilled_at ASC LIMIT 200`)
  const [sync] = await q(`SELECT max(updated_at) AS last FROM inn_orders`)
  const row = (r) => ({ id: String(r.id), name: r.name, link: orderLink(r.id), at: r.created_at, ageH: hrs(r.created_at), financial: r.financial, status: r.fulfill_status,
    total: r.total != null ? Number(r.total) : null, units: r.units, renewal: r.is_recurring, subscription: r.is_subscription, fulfilledAt: r.first_fulfilled_at,
    deliveredAt: r.delivered_at, shipping: r.display, carrier: r.tracking_company, tracking: r.tracking_number, country: r.country,
    daysInTransit: r.first_fulfilled_at ? Math.floor((Date.now() - new Date(r.first_fulfilled_at)) / 86400e3) : null })
  return { recent: recent.map(row), noTracking: noTracking.map(row), stuck: stuck.map(row), lastOrderUpdate: sync?.last || null }
}

// One order in full, straight from Shopify, so nobody has to open the admin.
export async function orderDetail(name) {
  const n = String(name || '').trim().replace(/^#?/, '#').toUpperCase()
  if (!/^#INN\d{3,}$/.test(n)) throw new Error('Use an InnaDerm order number like #INN20367')
  const json = await shopify.gql(`query { orders(first: 1, query: ${JSON.stringify('name:' + n)}) { nodes {
    id name createdAt processedAt cancelledAt displayFinancialStatus displayFulfillmentStatus tags note email
    currentTotalPriceSet { shopMoney { amount currencyCode } } totalRefundedSet { shopMoney { amount } }
    shippingAddress { name city provinceCode countryCodeV2 }
    lineItems(first: 20) { nodes { title variantTitle quantity sku } }
    fulfillments(first: 5) { createdAt deliveredAt inTransitAt displayStatus status trackingInfo(first: 2) { company number url } }
  } } }`)
  const o = json.data?.orders?.nodes?.[0]
  if (!o) return null
  const id = String(o.id).split('/').pop()
  return {
    id, name: o.name, link: orderLink(id), createdAt: o.createdAt, cancelledAt: o.cancelledAt, financial: o.displayFinancialStatus, fulfilment: o.displayFulfillmentStatus,
    tags: o.tags, note: o.note, email: o.email, total: Number(o.currentTotalPriceSet?.shopMoney?.amount || 0), currency: o.currentTotalPriceSet?.shopMoney?.currencyCode,
    refunded: Number(o.totalRefundedSet?.shopMoney?.amount || 0), customer: o.shippingAddress?.name || null,
    shipTo: [o.shippingAddress?.city, o.shippingAddress?.provinceCode, o.shippingAddress?.countryCodeV2].filter(Boolean).join(', '),
    items: (o.lineItems?.nodes || []).map((l) => ({ title: l.title, variant: l.variantTitle, qty: l.quantity, sku: l.sku })),
    fulfillments: (o.fulfillments || []).map((f) => ({ at: f.createdAt, deliveredAt: f.deliveredAt, inTransitAt: f.inTransitAt, status: f.displayStatus || f.status,
      tracking: (f.trackingInfo || []).map((t) => ({ company: t.company, number: t.number, url: t.url && /^https:\/\//.test(t.url) ? t.url : null })) })),
  }
}

// Risky support threads (dispute, legal, reaction) from the support Gmail.
export async function riskThreads() {
  await ensureCs()
  const rows = await q(`SELECT id, mailbox, subject, customer_name, last_excerpt, excerpt, flags, last_in_at, last_from, in_inbox, order_numbers, category
    FROM inn_cs_threads WHERE flags && ARRAY['chargeback','legal','reaction']::text[] AND last_in_at >= now() - interval '30 days'
    ORDER BY (last_from = 'in' AND in_inbox) DESC, last_in_at DESC LIMIT 40`)
  return rows.map((r) => ({
    id: r.id, link: `https://mail.google.com/mail/u/0/${r.mailbox ? `?authuser=${encodeURIComponent(r.mailbox)}` : ''}#all/${r.id}`,
    subject: r.subject || '(no subject)', customer: r.customer_name, said: String(r.last_excerpt || r.excerpt || '').slice(0, 400),
    flags: r.flags || [], at: r.last_in_at, waiting: r.last_from === 'in' && r.in_inbox, ageH: hrs(r.last_in_at), orders: r.order_numbers || [],
  }))
}

// The rates Calvin watches, this month and last, from the KPI history.
export async function calvinRates() {
  try {
    const k = await monthlyKpi()
    const m = k.months || []
    const pick = (x) => x && { month: x.month, orders: x.paidOrders, disputes: x.disputes, disputeRate: x.paidOrders ? (x.disputes / x.paidOrders) * 100 : null,
      refundRate: x.sales ? (x.refunded / x.sales) * 100 : null, replacements: x.replacements, sales: x.sales, refunded: x.refunded,
      aov: x.paidOrders ? x.sales / x.paidOrders : null }
    return { current: pick(m[m.length - 1]), previous: pick(m[m.length - 2]), disputesReadable: !k.disputes?.error, syncError: k.sync?.error || null }
  } catch (e) {
    return { error: String(e.message || e).slice(0, 160) }
  }
}
