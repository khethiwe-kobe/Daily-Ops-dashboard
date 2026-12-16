import { cacheGet, cacheSet, cached, ensureInnaderm } from '../innaderm/db'
import * as inn from '../innaderm/shopify'
import { listItems, saveItem } from './store'
import { q } from '../db'

// Live Shopify reads for the Command Center, one store per brand. Everything
// here is asked of Shopify at the time (cached a few minutes), never guessed:
// when a number can't be read, the reason is returned instead of a zero.
//
// InnaDerm uses the existing INNADERM_SHOPIFY_* app. Serentia needs its own
// app, set in Vercel and never in the repo:
//   SERENTIA_SHOPIFY_CLIENT_ID + SERENTIA_SHOPIFY_CLIENT_SECRET (Dev Dashboard app)
//   or SERENTIA_SHOPIFY_TOKEN (legacy shpat_ token)
//   SERENTIA_SHOPIFY_STORE if the store is not 867eb8-4.myshopify.com

const API_VERSION = '2026-01'
export const BRANDS = { INN: { key: 'INN', name: 'InnaDerm' }, SER: { key: 'SER', name: 'Serentia' } }
export const brandOf = (b) => (String(b || '').toUpperCase() === 'SER' ? 'SER' : 'INN')

const SER_DEFAULT_STORE = '867eb8-4.myshopify.com'
const serStore = () => (process.env.SERENTIA_SHOPIFY_STORE || SER_DEFAULT_STORE).replace(/^https?:\/\//, '').replace(/\/.*$/, '')
const serHasCC = () => !!(process.env.SERENTIA_SHOPIFY_CLIENT_ID && process.env.SERENTIA_SHOPIFY_CLIENT_SECRET)
export const configured = (brand) => (brand === 'SER' ? !!process.env.SERENTIA_SHOPIFY_TOKEN || serHasCC() : inn.configured())
export const storeDomain = (brand) => (brand === 'SER' ? serStore() : inn.store())
const handle = (brand) => storeDomain(brand).replace('.myshopify.com', '')
export const orderLink = (brand, id) => `https://admin.shopify.com/store/${handle(brand)}/orders/${id}`
export const orderSearch = (brand, name) => `https://admin.shopify.com/store/${handle(brand)}/orders?query=${encodeURIComponent(String(name || '').replace(/^#/, ''))}`
const gidNum = (gid) => String(gid || '').split('/').pop()

let serMem = null
async function serToken(force) {
  if (process.env.SERENTIA_SHOPIFY_TOKEN) return process.env.SERENTIA_SHOPIFY_TOKEN
  const ok = (t) => t && t.token && t.expiresAt - 6e5 > Date.now()
  if (!force && ok(serMem)) return serMem.token
  if (!force) { const hit = (await cacheGet('ser_shopify_token', 1e12))?.value; if (ok(hit)) { serMem = hit; return hit.token } }
  const r = await fetch(`https://${serStore()}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ grant_type: 'client_credentials', client_id: process.env.SERENTIA_SHOPIFY_CLIENT_ID.trim(), client_secret: process.env.SERENTIA_SHOPIFY_CLIENT_SECRET.trim() }),
  })
  const text = await r.text()
  let json = null
  try { json = JSON.parse(text) } catch {}
  if (!r.ok || !json?.access_token) throw new Error(`Serentia Shopify token HTTP ${r.status}: ${text.slice(0, 160)}`)
  serMem = { token: json.access_token, expiresAt: Date.now() + Number(json.expires_in || 86400) * 1000 }
  await cacheSet('ser_shopify_token', serMem)
  return serMem.token
}
async function serGql(query, variables) {
  const post = async (token) => fetch(`https://${serStore()}/admin/api/${API_VERSION}/graphql.json`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token }, body: JSON.stringify({ query, variables }),
  })
  let r = await post(await serToken())
  if (r.status === 401 && !process.env.SERENTIA_SHOPIFY_TOKEN) r = await post(await serToken(true))
  const text = await r.text()
  let json = null
  try { json = JSON.parse(text) } catch {}
  if (!r.ok || !json) throw new Error(`Shopify HTTP ${r.status}: ${text.slice(0, 160)}`)
  if (json.errors?.length) throw new Error('Shopify: ' + json.errors.map((e) => e.message).join('; ').slice(0, 300))
  return json
}

export async function gql(brand, query, variables = {}) {
  if (!configured(brand)) throw new Error(`${BRANDS[brand].name} Shopify is not connected`)
  await ensureInnaderm()
  return brand === 'SER' ? serGql(query, variables) : inn.gql(query, variables)
}

// Wait for Shopify's query-cost bucket instead of tripping THROTTLED.
async function breathe(json) {
  const c = json.extensions?.cost, t = c?.throttleStatus
  if (t && t.currentlyAvailable < (c.requestedQueryCost || 500)) {
    await new Promise((res) => setTimeout(res, Math.min(8000, ((c.requestedQueryCost - t.currentlyAvailable) / (t.restoreRate || 50)) * 1000 + 200)))
  }
}
// Walk a connection. `pick` returns { nodes, pageInfo } from the response.
async function walk(brand, query, variables, pick, maxPages) {
  const out = []
  let after = null, pages = 0, more = true
  while (more && pages < maxPages) {
    const json = await gql(brand, query, { ...variables, after })
    const conn = pick(json.data)
    if (!conn) break
    out.push(...conn.nodes)
    more = conn.pageInfo.hasNextPage
    after = conn.pageInfo.endCursor
    pages += 1
    if (more) await breathe(json)
  }
  return { nodes: out, complete: !more }
}

// ---------- Access ----------
// What each part of the page needs from the store's Shopify app.
export const NEEDS = [
  { scope: 'read_orders', for: 'Fulfilment, refunds and order details', required: true },
  { scope: 'read_shopify_payments_disputes', for: 'Dispute rate and the live chargeback list', required: true },
  { scope: 'read_discounts', for: 'Live offers (discount codes, automatic discounts, Kaching bundles)', required: true },
  { scope: 'read_customers', for: 'Each customer\'s order count on order details (VIP flag)', required: false },
  { scope: 'read_all_orders', for: 'Orders and refunds older than 60 days (Shopify shows apps only 60 days without it)', required: false },
]

export async function access(brand) {
  const base = { brand, name: BRANDS[brand].name, store: storeDomain(brand), storeAssumed: brand === 'SER' && !process.env.SERENTIA_SHOPIFY_STORE }
  if (!configured(brand)) return { ...base, connected: false, missing: NEEDS.map((n) => n.scope), needs: NEEDS }
  return cached(`om_access_${brand}`, 300, async () => {
    try {
      const j = await gql(brand, `{ shop { name currencyCode ianaTimezone } currentAppInstallation { accessScopes { handle } } }`)
      const scopes = (j.data.currentAppInstallation?.accessScopes || []).map((s) => s.handle)
      const has = (s) => scopes.includes(s) || scopes.includes(s.replace(/^read_/, 'write_'))
      return { ...base, connected: true, shop: j.data.shop, scopes, missing: NEEDS.filter((n) => !has(n.scope)).map((n) => n.scope), needs: NEEDS }
    } catch (e) {
      return { ...base, connected: false, error: String(e.message || e).slice(0, 240), missing: [], needs: NEEDS }
    }
  })
}

// Anything missing is logged once as a task under Systems, so access gets requested and tracked.
const OTHER_ACCESS = [
  { id: 'access_paypal_disputes', title: 'Request access: PayPal dispute data for both brands (read-only, or a monthly export)', notes: 'Shopify only counts Shopify Payments disputes. PayPal disputes (handled by Calvin for now) are not in the dispute rate until we can read them.' },
  { id: 'access_SER_loop', title: 'Request access: Serentia Loop API token (SERENTIA_LOOP_TOKEN in Vercel)', notes: 'Lets the Subscriptions tab check Serentia pause and cancel requests in Loop.' },
  { id: 'access_SER_inbox', title: 'Request access: Serentia support inbox (Re:amaze API or the Serentia Gmail) for risky-email tracking', notes: 'The risky support emails list reads the InnaDerm support Gmail only.' },
]
export async function logAccessTasks(list, actor) {
  const have = new Set((await listItems('task')).map((t) => t.id))
  const due = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10)
  const add = async (id, title, notes) => { if (!have.has(id)) { await saveItem('task', id, { title, area: 'Systems', due, status: 'todo', notes }, actor || 'access check'); have.add(id) } }
  for (const a of list) {
    if (!a) continue
    if (!a.connected && !a.error) {
      await add(`access_${a.brand}_app`, `Request access: ${a.name} Shopify app for the Command Center (client ID and secret into Vercel)`,
        `Needs scopes: ${NEEDS.map((n) => n.scope).join(', ')}. Store: ${a.store}${a.storeAssumed ? ' (assumed from the Loop link; confirm)' : ''}. Set ${a.brand === 'SER' ? 'SERENTIA' : 'INNADERM'}_SHOPIFY_CLIENT_ID and _CLIENT_SECRET in Vercel.`)
      continue
    }
    for (const s of a.missing || []) {
      const n = NEEDS.find((x) => x.scope === s)
      await add(`access_${a.brand}_${s}`, `Request access: ${a.name} Shopify app needs ${s}`, `${n?.for || ''}. Add the scope to the app in Shopify's Dev Dashboard, release the new version and approve it in the store.${s === 'read_all_orders' ? ' Shopify may ask for a reason before granting it.' : ''}`)
    }
  }
  for (const o of OTHER_ACCESS) await add(o.id, o.title, o.notes)
}

// ---------- Dates in the store's timezone ----------
async function tz(brand) {
  const a = await access(brand)
  return a.shop?.ianaTimezone || 'America/New_York'
}
const dayIn = (iso, zone) => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso))
function periodRange(period, zone) {
  const today = dayIn(new Date().toISOString(), zone)
  const [y, m] = today.split('-').map(Number)
  const first = (yy, mm) => `${yy}-${String(mm).padStart(2, '0')}-01`
  if (period === 'last') { const py = m === 1 ? y - 1 : y, pm = m === 1 ? 12 : m - 1; return { from: first(py, pm), to: first(y, m), label: 'Last month' } }
  if (period === '30') return { from: dayIn(new Date(Date.now() - 30 * 864e5).toISOString(), zone), to: null, label: 'Last 30 days' }
  return { from: first(y, m), to: null, label: 'This month' }
}
const inRange = (iso, r, zone) => { const d = dayIn(iso, zone); return d >= r.from && (!r.to || d < r.to) }
const rangeQuery = (field, r) => `${field}:>='${r.from}'${r.to ? ` ${field}:<'${r.to}'` : ''}`
const amt = (m) => Number(m?.shopMoney?.amount ?? m?.amount ?? 0)

// ---------- Orders in full ----------
// The customer's order count needs read_customers. Without that scope the
// order is read without it (no VIP count) instead of failing the whole page.
const noCustomers = {}
const orderFields = (brand) => `id name createdAt processedAt cancelledAt displayFinancialStatus displayFulfillmentStatus tags note email phone
  ${noCustomers[brand] ? '' : 'customer { numberOfOrders }'}
  shippingAddress { name address1 address2 city provinceCode zip countryCodeV2 phone }
  currentTotalPriceSet { shopMoney { amount currencyCode } } totalRefundedSet { shopMoney { amount } }
  discountCodes shippingLine { title }
  lineItems(first: 10) { nodes { title variantTitle quantity sku unfulfilledQuantity } }
  fulfillments(first: 5) { createdAt deliveredAt inTransitAt displayStatus status trackingInfo(first: 2) { company number url } }
  refunds(first: 5) { createdAt note totalRefundedSet { shopMoney { amount } } }`
async function orderGql(brand, build, vars) {
  try { return await gql(brand, build(orderFields(brand)), vars) } catch (e) {
    if (noCustomers[brand] || !/read_customers/.test(String(e.message))) throw e
    noCustomers[brand] = true
    return gql(brand, build(orderFields(brand)), vars)
  }
}

export function shapeOrder(brand, o) {
  const id = gidNum(o.id)
  return {
    id, name: o.name, link: orderLink(brand, id), createdAt: o.createdAt, cancelledAt: o.cancelledAt,
    ageH: Math.round((Date.now() - new Date(o.createdAt).getTime()) / 36e5),
    financial: o.displayFinancialStatus, fulfilment: o.displayFulfillmentStatus, tags: o.tags || [], note: o.note || null,
    email: o.email || null, phone: o.phone || o.shippingAddress?.phone || null, customer: o.shippingAddress?.name || null,
    orders: o.customer?.numberOfOrders != null ? Number(o.customer.numberOfOrders) : null,
    address: o.shippingAddress ? [o.shippingAddress.address1, o.shippingAddress.address2, o.shippingAddress.city, o.shippingAddress.provinceCode, o.shippingAddress.zip, o.shippingAddress.countryCodeV2].filter(Boolean).join(', ') : null,
    country: o.shippingAddress?.countryCodeV2 || null,
    total: amt(o.currentTotalPriceSet), currency: o.currentTotalPriceSet?.shopMoney?.currencyCode || 'USD', refunded: amt(o.totalRefundedSet),
    codes: o.discountCodes || [], shipping: o.shippingLine?.title || null,
    items: (o.lineItems?.nodes || []).map((l) => ({ title: l.title, variant: l.variantTitle, qty: l.quantity, unfulfilled: l.unfulfilledQuantity, sku: l.sku })),
    fulfillments: (o.fulfillments || []).map((f) => ({ at: f.createdAt, deliveredAt: f.deliveredAt, inTransitAt: f.inTransitAt, status: f.displayStatus || f.status,
      tracking: (f.trackingInfo || []).map((t) => ({ company: t.company, number: t.number, url: t.url && /^https:\/\//.test(t.url) ? t.url : null })) })),
    refunds: (o.refunds || []).map((r) => ({ at: r.createdAt, note: r.note, amount: amt(r.totalRefundedSet) })),
  }
}

async function fullOrders(brand, ids) {
  const out = []
  for (let i = 0; i < ids.length; i += 20) {
    const json = await orderGql(brand, (f) => `query Full($ids: [ID!]!) { nodes(ids: $ids) { ... on Order { ${f} } } }`, { ids: ids.slice(i, i + 20) })
    out.push(...(json.data.nodes || []).filter(Boolean))
    if (i + 20 < ids.length) await breathe(json)
  }
  return out
}

export async function orderByName(brand, name) {
  const n = String(name || '').trim().replace(/^#?/, '#').toUpperCase()
  if (!/^#[A-Z]{2,4}\d{3,}$/.test(n)) throw new Error('Use an order number like #INN20367 or #SER73504')
  const json = await orderGql(brand, (f) => `query One($q: String!) { orders(first: 1, query: $q) { nodes { ${f} } } }`, { q: `name:${n}` })
  const o = json.data?.orders?.nodes?.[0]
  return o ? shapeOrder(brand, o) : { notFound: true, name: n, link: orderSearch(brand, n) }
}

// Every order for one customer email, full detail (for the shareable case page).
export async function ordersByEmail(brand, email) {
  const e = String(email || '').trim().toLowerCase()
  if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(e)) return []
  const json = await orderGql(brand, (f) => `query ByEmail($q: String!) { orders(first: 15, sortKey: CREATED_AT, reverse: true, query: $q) { nodes { ${f} } } }`, { q: `email:${e}` })
  return (json.data?.orders?.nodes || []).map((o) => shapeOrder(brand, o))
}
export const isReplacement = (o) => (o.tags || []).some((t) => REPLACEMENT_TAG.test(t)) || (Number(o.total) === 0 && !o.cancelledAt)

// ---------- Fulfilment ----------
const OPEN = ['UNFULFILLED', 'PARTIALLY_FULFILLED', 'IN_PROGRESS', 'ON_HOLD', 'SCHEDULED', 'PENDING_FULFILLMENT', 'OPEN', 'REQUEST_DECLINED']
const PAID = ['PAID', 'PARTIALLY_PAID', 'PARTIALLY_REFUNDED']

// Paid, not shipped, placed 24 hours to 60 days ago: found with a light walk,
// checked against Shopify's own status in code (the search only narrows), then
// read in full so every row carries the whole order.
export async function fulfilment(brand) {
  return cached(`om_fulfil_${brand}`, 300, async () => {
    const since = new Date(Date.now() - 60 * 864e5).toISOString(), until = new Date(Date.now() - 24 * 36e5).toISOString()
    const light = await walk(brand, `query Open($q: String!, $after: String) { orders(first: 100, query: $q, sortKey: CREATED_AT, after: $after) {
        pageInfo { hasNextPage endCursor } nodes { id createdAt cancelledAt test displayFinancialStatus displayFulfillmentStatus } } }`,
      { q: `created_at:>='${since}' created_at:<='${until}' (fulfillment_status:unshipped OR fulfillment_status:partial OR fulfillment_status:on_hold OR fulfillment_status:scheduled)` },
      (d) => d.orders, 15)
    const ids = light.nodes.filter((o) => !o.cancelledAt && !o.test && OPEN.includes(o.displayFulfillmentStatus) && PAID.includes(o.displayFinancialStatus)).map((o) => o.id)
    const full = (await fullOrders(brand, ids)).map((o) => shapeOrder(brand, o)).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    const c = await gql(brand, `query C($q: String!) { ordersCount(query: $q, limit: 10000) { count } }`, { q: `created_at:>='${new Date(Date.now() - 24 * 36e5).toISOString()}'` })
    return { brand, unshipped: full, complete: light.complete, newLast24h: c.data.ordersCount?.count ?? null, checkedAt: new Date().toISOString() }
  })
}

// Shopify Payments disputes. The top-level `disputes` list needs only
// read_shopify_payments_disputes; `shopifyPaymentsAccount.disputes` also needs
// read_shopify_payments_accounts, so it is only the fallback.
const DISPUTE_FIELDS = `id initiatedAt status type evidenceDueBy finalizedOn reasonDetails { reason } amount { amount currencyCode } order { id name }`
async function listDisputes(brand, maxPages) {
  try {
    return await walk(brand, `query D($after: String) { disputes(first: 50, after: $after) { pageInfo { hasNextPage endCursor } nodes { ${DISPUTE_FIELDS} } } }`, {}, (x) => x.disputes, maxPages)
  } catch (e) {
    if (!/disputes/i.test(String(e.message)) || !/exist|undefined|field/i.test(String(e.message))) throw e
  }
  return walk(brand, `query D($after: String) { shopifyPaymentsAccount { disputes(first: 50, after: $after) { pageInfo { hasNextPage endCursor } nodes { ${DISPUTE_FIELDS} } } } }`,
    {}, (x) => { if (!x.shopifyPaymentsAccount) throw new Error('Shopify Payments is not set up on this store, so Shopify has no disputes to read'); return x.shopifyPaymentsAccount.disputes }, maxPages)
}
const disputeAccessMsg = (m) => /read_shopify_payments_accounts|read_shopify_payments`/.test(m) ? 'needs the read_shopify_payments_accounts permission on the Shopify app'
  : /access|scope|denied|permission|not approved/i.test(m) ? 'needs the read_shopify_payments_disputes permission on the Shopify app' : m.slice(0, 200)

// ---------- Refunds, replacements and disputes for a period ----------
const REPLACEMENT_TAG = /replace|exchange|reship|resend|re-send/i

export async function rates(brand, period) {
  const zone = await tz(brand)
  const r = periodRange(period, zone)
  return cached(`om_rates_${brand}_${period}_${r.from}`, 600, async () => {
    // Every order placed in the period (light), for revenue and order count.
    const orders = await walk(brand, `query P($q: String!, $after: String) { orders(first: 100, query: $q, after: $after) {
        pageInfo { hasNextPage endCursor } nodes { id name createdAt cancelledAt test tags totalPriceSet { shopMoney { amount } } } } }`,
      { q: rangeQuery('created_at', r) }, (d) => d.orders, 40)
    const live = orders.nodes.filter((o) => !o.cancelledAt && !o.test)
    const paid = live.filter((o) => amt(o.totalPriceSet) > 0 && !(o.tags || []).some((t) => REPLACEMENT_TAG.test(t)))
    const revenue = paid.reduce((s, o) => s + amt(o.totalPriceSet), 0)
    // Replacements: $0 orders or ones tagged for it, valued at the items' list price.
    const repl = live.filter((o) => !paid.includes(o))
    let replValue = 0
    const replRows = []
    for (let i = 0; i < repl.length; i += 25) {
      const json = await gql(brand, `query R($ids: [ID!]!) { nodes(ids: $ids) { ... on Order { id name createdAt lineItems(first: 10) { nodes { title quantity originalTotalSet { shopMoney { amount } } } } } } }`, { ids: repl.slice(i, i + 25).map((o) => o.id) })
      for (const o of (json.data.nodes || []).filter(Boolean)) {
        const v = (o.lineItems?.nodes || []).reduce((s, l) => s + amt(l.originalTotalSet), 0)
        replValue += v
        replRows.push({ id: gidNum(o.id), name: o.name, at: o.createdAt, value: v, link: orderLink(brand, gidNum(o.id)), items: (o.lineItems?.nodes || []).map((l) => `${l.quantity} × ${l.title}`).join(', ') })
      }
    }
    // Refunds made in the period, on any order Shopify lets the app see.
    const refOrders = await walk(brand, `query F($q: String!, $after: String) { orders(first: 25, query: $q, after: $after) {
        pageInfo { hasNextPage endCursor } nodes { id name createdAt email shippingAddress { name } displayFinancialStatus currentTotalPriceSet { shopMoney { amount } }
          refunds(first: 5) { id createdAt note totalRefundedSet { shopMoney { amount } } refundLineItems(first: 3) { nodes { quantity lineItem { title } } } } } } }`,
      { q: `updated_at:>='${r.from}' (financial_status:refunded OR financial_status:partially_refunded)` }, (d) => d.orders, 20)
    const refunds = []
    for (const o of refOrders.nodes) {
      for (const f of o.refunds || []) {
        if (!f.createdAt || !inRange(f.createdAt, r, zone)) continue
        const a = amt(f.totalRefundedSet)
        if (!a) continue
        refunds.push({ id: gidNum(f.id), orderId: gidNum(o.id), order: o.name, link: orderLink(brand, gidNum(o.id)), at: f.createdAt, amount: a, orderTotal: amt(o.currentTotalPriceSet),
          orderPlaced: o.createdAt, customer: o.shippingAddress?.name || null, note: f.note || null, full: o.displayFinancialStatus === 'REFUNDED',
          items: (f.refundLineItems?.nodes || []).map((l) => `${l.quantity} × ${l.lineItem?.title || ''}`).join(', ') })
      }
    }
    refunds.sort((a, b) => b.at.localeCompare(a.at))
    const refunded = refunds.reduce((s, x) => s + x.amount, 0)
    // Disputes opened in the period (Shopify Payments only).
    let disputes = null, disputesError = null
    try {
      const d = await listDisputes(brand, 10)
      disputes = d.nodes.map((x) => ({ id: gidNum(x.id), at: x.initiatedAt, status: x.status, type: x.type, due: x.evidenceDueBy, finalized: x.finalizedOn, reason: x.reasonDetails?.reason || null,
        amount: amt(x.amount), order: x.order?.name || null, link: x.order ? orderLink(brand, gidNum(x.order.id)) : null }))
    } catch (e) {
      const m = String(e.message || e)
      disputesError = disputeAccessMsg(m)
    }
    const inP = disputes ? disputes.filter((x) => inRange(x.at, r, zone)) : null
    return {
      brand, period, label: r.label, from: r.from, to: r.to, zone, complete: orders.complete && refOrders.complete,
      orders: paid.length, revenue, refunded, refunds, replacements: replRows, replValue,
      refundRate: revenue ? (refunded / revenue) * 100 : null, refundPlusRate: revenue ? ((refunded + replValue) / revenue) * 100 : null,
      disputes: inP ? inP.length : null, chargebacks: inP ? inP.filter((x) => x.type === 'CHARGEBACK').length : null,
      disputeRate: inP && paid.length ? (inP.length / paid.length) * 100 : null, disputesError,
      openDisputes: disputes ? disputes.filter((x) => ['NEEDS_RESPONSE', 'UNDER_REVIEW'].includes(x.status)).sort((a, b) => String(a.due).localeCompare(String(b.due))) : null,
      checkedAt: new Date().toISOString(),
    }
  })
}

// ---------- Disputes by order type (subscriptions started 1 Sep 2026) ----------
// Each Shopify Payments dispute is matched to its order and labelled a renewal,
// a first subscription order or a one-time order, the same way the InnaDerm
// order sync labels orders (Loop renewal tags / subscription contract source,
// subscription tags or the Loop app). Orders Shopify won't show the app (older
// than 60 days without read_all_orders) fall back to the synced order table;
// if neither has them, the dispute is counted as "unknown", never guessed.
const SUBS_SINCE = '2026-09-01'
function orderType(o) {
  const tags = (o.tags || []).map((t) => String(t).toLowerCase())
  const app = String(o.app?.name || '').toLowerCase()
  const src = String(o.sourceName || '').toLowerCase()
  const recurring = tags.some((t) => /recurring|renewal/.test(t)) || src === 'subscription_contract'
  const subscription = recurring || tags.some((t) => /subscri/.test(t)) || /loop/.test(app)
  return recurring ? 'renewal' : subscription ? 'first' : 'one-time'
}
export async function disputeLink(brand, all = false) {
  const since = all ? '2000-01-01' : SUBS_SINCE
  return cached(`om_dlink_${brand}${all ? '_all' : ''}`, 900, async () => {
    const d = await listDisputes(brand, 20)
    const list = d.nodes.filter((x) => String(x.initiatedAt) >= since)
    const ids = [...new Set(list.map((x) => x.order?.id).filter(Boolean))]
    const info = {}
    for (let i = 0; i < ids.length; i += 25) {
      const j = await gql(brand, `query O($ids: [ID!]!) { nodes(ids: $ids) { ... on Order { id createdAt tags sourceName app { name } } } }`, { ids: ids.slice(i, i + 25) })
      for (const o of (j.data.nodes || []).filter(Boolean)) info[o.id] = { type: orderType(o), placed: o.createdAt }
    }
    let synced = false
    if (brand === 'INN') {
      await ensureInnaderm()
      const missing = ids.filter((id) => !info[id]).map((id) => gidNum(id))
      if (missing.length) {
        const r = await q(`SELECT id, created_at, is_recurring, is_subscription FROM inn_orders WHERE id = ANY($1::bigint[])`, [missing])
        for (const o of r) info[`gid://shopify/Order/${o.id}`] = { type: o.is_recurring ? 'renewal' : o.is_subscription ? 'first' : 'one-time', placed: new Date(o.created_at).toISOString() }
      }
      synced = true
    }
    const rows = list.map((x) => {
      const o = x.order ? info[x.order.id] : null
      return { id: gidNum(x.id), at: x.initiatedAt, status: x.status, kind: x.type, reason: x.reasonDetails?.reason || null, amount: amt(x.amount),
        order: x.order?.name || null, link: x.order ? orderLink(brand, gidNum(x.order.id)) : null, type: o?.type || 'unknown', placed: o?.placed || null }
    }).sort((a, b) => b.at.localeCompare(a.at))
    const TYPES = ['renewal', 'first', 'one-time', 'unknown']
    const byType = Object.fromEntries(TYPES.map((t) => [t, { disputes: 0, amount: 0, reasons: {}, onNewOrders: 0 }]))
    const months = {}
    for (const r of rows) {
      const t = byType[r.type]
      t.disputes += 1; t.amount += r.amount
      const k = r.reason || 'not given'; t.reasons[k] = (t.reasons[k] || 0) + 1
      if (r.placed && r.placed >= SUBS_SINCE) t.onNewOrders += 1
      const m = r.at.slice(0, 7); months[m] = months[m] || Object.fromEntries(TYPES.map((x) => [x, 0])); months[m][r.type] += 1
    }
    // Orders of each type placed since 1 Sep (InnaDerm sync table), for disputes per 100 orders.
    if (synced) {
      const c = await q(`SELECT COUNT(*) FILTER (WHERE is_recurring)::int AS renewal, COUNT(*) FILTER (WHERE is_subscription AND NOT is_recurring)::int AS first,
          COUNT(*) FILTER (WHERE NOT is_subscription AND NOT is_recurring)::int AS one_time, MIN(created_at) AS oldest
        FROM inn_orders WHERE created_at >= $1 AND cancelled_at IS NULL AND total > 0`, [SUBS_SINCE])
      const row = c[0] || {}
      byType.renewal.orders = row.renewal; byType.first.orders = row.first; byType['one-time'].orders = row.one_time
    }
    return { brand, since: all ? 'all' : SUBS_SINCE, all, total: d.nodes.length, complete: d.complete, rows, byType, months: Object.entries(months).sort().map(([month, v]) => ({ month, ...v })),
      denominators: synced ? 'Orders placed since 1 Sep in the synced order table (paid, not cancelled)' : null, checkedAt: new Date().toISOString() }
  })
}

// ---------- Offers live in Shopify ----------
export async function offers(brand) {
  return cached(`om_offers_${brand}`, 600, async () => {
    const both = `title status startsAt endsAt`
    const codes = `asyncUsageCount codes(first: 3) { nodes { code } }`
    const app = `appDiscountType { title app { title } }`
    const d = await walk(brand, `query O($after: String) { discountNodes(first: 50, after: $after, query: "status:active OR status:scheduled") {
        pageInfo { hasNextPage endCursor } nodes { id discount { __typename
          ... on DiscountCodeBasic { ${both} summary ${codes} }
          ... on DiscountCodeBxgy { ${both} summary ${codes} }
          ... on DiscountCodeFreeShipping { ${both} summary ${codes} }
          ... on DiscountCodeApp { ${both} ${codes} ${app} }
          ... on DiscountAutomaticBasic { ${both} summary }
          ... on DiscountAutomaticBxgy { ${both} summary }
          ... on DiscountAutomaticFreeShipping { ${both} summary }
          ... on DiscountAutomaticApp { ${both} ${app} } } } } }`, {}, (x) => x.discountNodes, 8)
    const list = d.nodes.map((n) => ({ id: gidNum(n.id), kind: n.discount.__typename, ...n.discount })).filter((x) => ['ACTIVE', 'SCHEDULED'].includes(x.status)).map((x) => ({
      id: x.id, title: x.title, status: x.status, startsAt: x.startsAt, endsAt: x.endsAt,
      type: /^DiscountCode/.test(x.kind) ? 'Code' : 'Automatic', app: x.appDiscountType ? `${x.appDiscountType.app?.title || ''} ${x.appDiscountType.title || ''}`.trim() : null,
      summary: x.summary || null, codes: (x.codes?.nodes || []).map((c) => c.code), used: x.asyncUsageCount ?? null,
      link: `https://admin.shopify.com/store/${handle(brand)}/discounts/${x.id}`,
    }))
    return { brand, offers: list.sort((a, b) => (a.status !== 'ACTIVE') - (b.status !== 'ACTIVE') || String(a.endsAt || '9').localeCompare(String(b.endsAt || '9'))), checkedAt: new Date().toISOString() }
  })
}
