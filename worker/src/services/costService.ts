import {
  computeQuoteCompanyCost,
  hasRoleAtLeast,
  type ActorContext,
  type CompanyCostBreakdown,
  type EffectiveCatalog,
  type QuoteConfig,
} from '@sliding-doors/shared';

/**
 * Server-side role gate for Dealer / Company Cost.
 * Returns undefined for regular 'user' role so dealer cost never leaks in user-scoped API responses.
 */
export function computeAdminCompanyCost(
  actor: Pick<ActorContext, 'role'>,
  options: Array<{ tabId?: string; tabName: string; config: QuoteConfig }>,
  catalog?: EffectiveCatalog
): CompanyCostBreakdown | undefined {
  if (!hasRoleAtLeast(actor.role, 'admin')) {
    return undefined;
  }
  return computeQuoteCompanyCost(options, catalog);
}
