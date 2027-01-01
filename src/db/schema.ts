import { relations } from 'drizzle-orm';
import { boolean, index, integer, numeric, pgTable, serial, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';

export const tenants = pgTable('tenants', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  name: text('name').notNull(),
  timeZone: text('time_zone').notNull().default('Africa/Cairo'),
  currency: text('currency').notNull().default('EGP'),
  vatRate: numeric('vat_rate', { precision: 5, scale: 2 }).notNull().default('14.00'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  role: text('role').notNull().default('owner'),
  tenantId: integer('tenant_id').references(() => tenants.id),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const products = pgTable(
  'products',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id)
      .notNull(),
    sku: text('sku').notNull(),
    barcode: text('barcode'),
    name: text('name').notNull(),
    category: text('category').default(''),
    unit: text('unit').default('piece'),
    costPrice: numeric('cost_price', { precision: 14, scale: 2 }).notNull().default('0.00'),
    salePrice: numeric('sale_price', { precision: 14, scale: 2 }).notNull().default('0.00'),
    stockQty: numeric('stock_qty', { precision: 14, scale: 3 }).notNull().default('0.000'),
    minStock: numeric('min_stock', { precision: 14, scale: 3 }).notNull().default('0.000'),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('products_tenant_sku_idx').on(table.tenantId, table.sku),
    index('products_tenant_barcode_idx').on(table.tenantId, table.barcode),
  ]
);

export const batches = pgTable(
  'batches',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id)
      .notNull(),
    productId: integer('product_id')
      .references(() => products.id)
      .notNull(),
    lotNumber: text('lot_number').default(''),
    remainingQty: numeric('remaining_qty', { precision: 14, scale: 3 }).notNull().default('0.000'),
    expiryDate: text('expiry_date').notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('batches_tenant_expiry_idx').on(table.tenantId, table.expiryDate)]
);

export const parties = pgTable(
  'parties',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id)
      .notNull(),
    type: text('type').notNull(),
    name: text('name').notNull(),
    phone: text('phone').default(''),
    creditLimit: numeric('credit_limit', { precision: 14, scale: 2 }).notNull().default('0.00'),
    balance: numeric('balance', { precision: 14, scale: 2 }).notNull().default('0.00'),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('parties_tenant_type_idx').on(table.tenantId, table.type)]
);

export const sales = pgTable(
  'sales',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id)
      .notNull(),
    invoiceNo: text('invoice_no').notNull(),
    partyId: integer('party_id').references(() => parties.id),
    paymentMethod: text('payment_method').notNull().default('cash'),
    netRevenue: numeric('net_revenue', { precision: 14, scale: 2 }).notNull().default('0.00'),
    vatTotal: numeric('vat_total', { precision: 14, scale: 2 }).notNull().default('0.00'),
    discountTotal: numeric('discount_total', { precision: 14, scale: 2 }).notNull().default('0.00'),
    grossTotal: numeric('gross_total', { precision: 14, scale: 2 }).notNull().default('0.00'),
    cogsTotal: numeric('cogs_total', { precision: 14, scale: 2 }).notNull().default('0.00'),
    refunded: boolean('refunded').notNull().default(false),
    soldDay: text('sold_day').notNull(),
    soldAt: timestamp('sold_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('sales_tenant_invoice_idx').on(table.tenantId, table.invoiceNo),
    index('sales_tenant_sold_day_idx').on(table.tenantId, table.soldDay),
  ]
);

export const saleItems = pgTable(
  'sale_items',
  {
    id: serial('id').primaryKey(),
    saleId: integer('sale_id')
      .references(() => sales.id)
      .notNull(),
    productId: integer('product_id').references(() => products.id),
    name: text('name').notNull(),
    qty: numeric('qty', { precision: 14, scale: 3 }).notNull(),
    unitPrice: numeric('unit_price', { precision: 14, scale: 2 }).notNull(),
    lineTotal: numeric('line_total', { precision: 14, scale: 2 }).notNull(),
    unitCost: numeric('unit_cost', { precision: 14, scale: 2 }).notNull().default('0.00'),
  },
  (table) => [index('sale_items_sale_idx').on(table.saleId)]
);

export const expenses = pgTable(
  'expenses',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id)
      .notNull(),
    category: text('category').notNull(),
    note: text('note').default(''),
    amount: numeric('amount', { precision: 14, scale: 2 }).notNull(),
    expenseDay: text('expense_day').notNull(),
    voided: boolean('voided').notNull().default(false),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('expenses_tenant_day_idx').on(table.tenantId, table.expenseDay)]
);

export const etaDocuments = pgTable(
  'eta_documents',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id)
      .notNull(),
    saleId: integer('sale_id').references(() => sales.id),
    docType: text('doc_type').notNull().default('einvoice'),
    environment: text('environment').notNull().default('sandbox'),
    signerMode: text('signer_mode').notNull().default('external-signer-http'),
    status: text('status').notNull().default('draft'),
    digestHex: text('digest_hex').default(''),
    submissionUuid: text('submission_uuid').default(''),
    errorMessage: text('error_message').default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('eta_documents_tenant_status_idx').on(table.tenantId, table.status)]
);

export const tenantsRelations = relations(tenants, ({ many }) => ({
  users: many(users),
  products: many(products),
  sales: many(sales),
  parties: many(parties),
  expenses: many(expenses),
  etaDocuments: many(etaDocuments),
}));

export const salesRelations = relations(sales, ({ one, many }) => ({
  tenant: one(tenants, { fields: [sales.tenantId], references: [tenants.id] }),
  party: one(parties, { fields: [sales.partyId], references: [parties.id] }),
  items: many(saleItems),
}));

export const saleItemsRelations = relations(saleItems, ({ one }) => ({
  sale: one(sales, { fields: [saleItems.saleId], references: [sales.id] }),
  product: one(products, { fields: [saleItems.productId], references: [products.id] }),
}));

export const crmDeals = pgTable(
  'crm_deals',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id)
      .notNull(),
    partyId: integer('party_id').references(() => parties.id),
    title: text('title').notNull(),
    stage: text('stage').notNull().default('new'),
    value: numeric('value', { precision: 14, scale: 2 }).notNull().default('0.00'),
    expectedCloseDay: text('expected_close_day').default(''),
    lostReason: text('lost_reason').default(''),
    note: text('note').default(''),
    stageChangedAt: timestamp('stage_changed_at').defaultNow().notNull(),
    createdAt: timestamp('created_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [index('crm_deals_tenant_stage_idx').on(table.tenantId, table.stage)]
);

export const crmQuotes = pgTable(
  'crm_quotes',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id)
      .notNull(),
    partyId: integer('party_id').references(() => parties.id),
    dealId: integer('deal_id').references(() => crmDeals.id),
    quoteNo: text('quote_no').notNull(),
    subtotal: numeric('subtotal', { precision: 14, scale: 2 }).notNull().default('0.00'),
    discount: numeric('discount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    total: numeric('total', { precision: 14, scale: 2 }).notNull().default('0.00'),
    validUntil: text('valid_until').default(''),
    status: text('status').notNull().default('open'),
    note: text('note').default(''),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('crm_quotes_tenant_no_idx').on(table.tenantId, table.quoteNo)]
);

export const crmConsents = pgTable(
  'crm_consents',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id)
      .notNull(),
    partyId: integer('party_id').references(() => parties.id),
    phoneKey: text('phone_key').notNull(),
    marketingConsent: boolean('marketing_consent').notNull().default(true),
    reason: text('reason').default(''),
    updatedBy: text('updated_by').default('owner'),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('crm_consents_tenant_phone_idx').on(table.tenantId, table.phoneKey)]
);

export const crmSegments = pgTable(
  'crm_segments',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id)
      .notNull(),
    partyId: integer('party_id')
      .references(() => parties.id)
      .notNull(),
    segment: text('segment').notNull(),
    tier: text('tier').notNull().default('bronze'),
    rScore: integer('r_score').notNull().default(1),
    fScore: integer('f_score').notNull().default(1),
    mScore: integer('m_score').notNull().default(1),
    totalSpent: numeric('total_spent', { precision: 14, scale: 2 }).notNull().default('0.00'),
    ordersCount: integer('orders_count').notNull().default(0),
    asOfDay: text('as_of_day').notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('crm_segments_tenant_party_idx').on(table.tenantId, table.partyId),
    index('crm_segments_tenant_seg_idx').on(table.tenantId, table.segment),
  ]
);

export const crmTasks = pgTable(
  'crm_tasks',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id)
      .notNull(),
    partyId: integer('party_id').references(() => parties.id),
    title: text('title').notNull(),
    kind: text('kind').notNull().default('call'),
    dueDay: text('due_day').notNull(),
    status: text('status').notNull().default('open'),
    note: text('note').default(''),
    outcome: text('outcome').default(''),
    completedAt: timestamp('completed_at'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('crm_tasks_tenant_status_due_idx').on(table.tenantId, table.status, table.dueDay)]
);

export const crmCampaigns = pgTable(
  'crm_campaigns',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id)
      .notNull(),
    title: text('title').notNull(),
    segment: text('segment').notNull().default('all'),
    templateKey: text('template_key').default(''),
    couponCode: text('coupon_code').default(''),
    body: text('body').notNull(),
    status: text('status').notNull().default('active'),
    attributionDays: integer('attribution_days').notNull().default(14),
    sentAt: timestamp('sent_at').defaultNow().notNull(),
    createdBy: text('created_by').default('owner'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('crm_campaigns_tenant_sent_idx').on(table.tenantId, table.sentAt)]
);

export const crmCampaignRecipients = pgTable(
  'crm_campaign_recipients',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id)
      .notNull(),
    campaignId: integer('campaign_id')
      .references(() => crmCampaigns.id)
      .notNull(),
    partyId: integer('party_id').references(() => parties.id),
    phone: text('phone').notNull(),
    status: text('status').notNull().default('ready_link'),
    attributedSaleId: integer('attributed_sale_id').references(() => sales.id),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('crm_camp_recipients_camp_idx').on(table.campaignId, table.status)]
);

export const crmLoyaltyLedger = pgTable(
  'crm_loyalty_ledger',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id)
      .notNull(),
    partyId: integer('party_id')
      .references(() => parties.id)
      .notNull(),
    kind: text('kind').notNull().default('adjust'),
    deltaPoints: integer('delta_points').notNull(),
    balanceAfter: integer('balance_after').notNull(),
    ref: text('ref').default(''),
    note: text('note').default(''),
    idempotencyKey: text('idempotency_key').default(''),
    actor: text('actor').default('owner'),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [index('crm_loyalty_tenant_party_idx').on(table.tenantId, table.partyId)]
);

export const crmCoupons = pgTable(
  'crm_coupons',
  {
    id: serial('id').primaryKey(),
    tenantId: integer('tenant_id')
      .references(() => tenants.id)
      .notNull(),
    code: text('code').notNull(),
    kind: text('kind').notNull().default('percent'),
    value: numeric('value', { precision: 14, scale: 2 }).notNull(),
    minOrderAmount: numeric('min_order_amount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    maxDiscount: numeric('max_discount', { precision: 14, scale: 2 }).notNull().default('0.00'),
    usageLimit: integer('usage_limit').notNull().default(0),
    usedCount: integer('used_count').notNull().default(0),
    expiresDay: text('expires_day').default(''),
    active: boolean('active').notNull().default(true),
    createdAt: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => [uniqueIndex('crm_coupons_tenant_code_idx').on(table.tenantId, table.code)]
);

