// Dukkan commercial growth & operations facade.
// Re-exports shared helpers and composes split public/authenticated route handlers.
import { ensureCommerce } from './commerce-helpers.js';
import { createCommercePublicHandler } from './commerce-public.js';
import { createCommerceAuthedHandler } from './commerce-authed.js';
import { createStoreCustomerHandler } from './store-customers.js';

export {
  ensureCommerce,
  ensureSaleToken,
  ensureOrderToken,
  evaluateCoupon,
  buildSupplierComparison,
  getRatingStats,
  buildLoyaltyCard,
  resolveCampaignAudience,
  formatCampaignMessage,
} from './commerce-helpers.js';

export function createCommerceHandlers(ctx) {
  ensureCommerce(ctx.data);
  const basePublic = createCommercePublicHandler(ctx);
  const storeCustomer = createStoreCustomerHandler(ctx);
  return {
    async handlePublic(req, res, url, p, method) {
      if ((await storeCustomer(req, res, url, p, method)) !== false) return true;
      return basePublic(req, res, url, p, method);
    },
    handleAuthed: createCommerceAuthedHandler(ctx),
  };
}
