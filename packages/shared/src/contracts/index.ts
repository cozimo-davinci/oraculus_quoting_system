import { z } from 'zod';
import type { QuoteConfig, PriceBreakdown, DoorSeries } from '../pricing/types';
import { CATALOG_VERSION } from '../catalog/standardLookup';
import { formatArchitecturalInches } from '../catalog/helpers';
import { CatalogPatchSchema } from '../catalog/effectiveCatalog';
import { normalizeSupportedLanguageCode } from '../constants/languages';

export type UserRole = 'user' | 'admin' | 'sysadmin';

export type ActiveDoorSeries = 'Capri' | 'Amalfi';

export const ALL_ACTIVE_DOOR_SERIES: readonly ActiveDoorSeries[] = ['Capri', 'Amalfi'] as const;

const ROLE_RANK: Record<UserRole, number> = {
  user: 0,
  admin: 1,
  sysadmin: 2,
};

export function normalizeUserRole(value: unknown): UserRole {
  if (value === 'sysadmin') return 'sysadmin';
  if (value === 'admin') return 'admin';
  return 'user';
}

export function hasRoleAtLeast(role: UserRole | null | undefined, minRole: UserRole): boolean {
  if (!role) return false;
  return (ROLE_RANK[role] ?? 0) >= ROLE_RANK[minRole];
}

export function normalizeAllowedSeries(value: unknown): ActiveDoorSeries[] {
  if (!Array.isArray(value)) return [...ALL_ACTIVE_DOOR_SERIES];
  const filtered = Array.from(
    new Set(value.filter((item): item is ActiveDoorSeries => item === 'Capri' || item === 'Amalfi'))
  );
  return filtered.length > 0 ? filtered : [...ALL_ACTIVE_DOOR_SERIES];
}

export interface ActorContext {
  userId: string;
  email?: string;
  fullName?: string | null;
  preferredLanguage?: string | null;
  role: UserRole;
  allowedSeries: ActiveDoorSeries[];
  accessToken: string;
}

export const PLACE_ID_REGEX = /^[A-Za-z0-9_-]{10,256}$/;

export function createDefaultQuoteConfig(series: 'Capri' | 'Amalfi' = 'Capri'): QuoteConfig {
  return {
    activeSeries: series,
    projectType: 'renovation',
    installationType: 'retrofit',
    panels: '2',
    operation: 'left',
    isCustom: false,
    standardW: 71.5,
    standardH: 79.25,
    standardPrice: undefined,
    customW: 71.5,
    customH: 79.25,
    hasRetractableScreen: false,
    retractableScreenW: 0,
    retractableScreenH: 0,
    discountRetractableScreen: true,
    includeNewConstructionInstall: false,
    installMargin: 0.3,
    isLongDistanceInstall: false,
    longDistanceRatePerSqft: 16,
    doorQuantity: 1,
    frameDepth: 5.875,
    exteriorColor: 'Standard White',
    interiorColor: 'Standard White',
    davinci: false,
    tuttonero: false,
    keylock: false,
    kicklock: false,
    topbolt: false,
    petmesh: false,
    selectedLock: null,
    miniBlinds: 'none',
    brickmold: '0',
    jambExtension: '0',
    grillStyle: 'none',
    grillCols: 2,
    grillRows: 2,
    transomSize: 0,
    transomHeightInches: 0,
    transomSpan: 'door-only',
    transomGlass: 'base',
    transomPrivacy: false,
    transomSplit: false,
    transomShape: 'rectangular',
    transomLegHeight: 50,
    transomLegMode: 'percent',
    transomLegInches: 6,
    transomFinish: 'frameAndStop',
    selectedGlazing: null,
    sideliteQuantity: 0,
    sidelitePosition: 'left',
    sideliteSize: 8,
    sideliteGlass: 'baseLowE',
    discountValue: 0,
    discountType: 'percent',
    surchargeValue: 0,
    surchargeType: 'dollar',
    notes: '',
    quoteName: '',
    customerName: '',
    customerEmail: '',
    customerPhone: '',
    customerAddress: '',
    customerCity: '',
    customerProvince: '',
    customerPostalCode: '',
  };
}

export const DoorConfigBaseSchema = z.object({
  activeSeries: z.enum(['Capri', 'Amalfi']).default('Capri'),
  projectType: z.enum(['new', 'renovation']).default('renovation'),
  installationType: z.enum(['retrofit', 'brick', 'stud']).default('retrofit'),
  panels: z.enum(['2', '3', '4']).default('2'),
  operation: z.enum(['left', 'right']).default('left'),
  isCustom: z.boolean().default(false),
  standardW: z.coerce.number().min(36).max(240).default(71.5),
  standardH: z.coerce.number().min(60).max(120).default(79.25),
  // Accepted for backward compatibility from legacy payloads, NEVER trusted by server math
  standardPrice: z.coerce.number().optional(),
  customW: z.coerce.number().min(0).max(240).default(71.5),
  customH: z.coerce.number().min(0).max(120).default(79.25),

  hasRetractableScreen: z.boolean().default(false),
  retractableScreenW: z.coerce.number().min(0).max(240).default(0),
  retractableScreenH: z.coerce.number().min(0).max(120).default(0),
  discountRetractableScreen: z.boolean().default(true),

  includeNewConstructionInstall: z.boolean().default(false),
  installMargin: z.coerce.number().min(0.05).max(0.85).default(0.3),
  isLongDistanceInstall: z.boolean().default(false),
  longDistanceRatePerSqft: z.coerce.number().min(1).max(500).default(16),

  doorQuantity: z.coerce.number().int().min(1).max(100).default(1),
  frameDepth: z.coerce.number().min(4).max(10).default(5.875),

  exteriorColor: z.string().max(120).default('Standard White'),
  interiorColor: z.string().max(120).default('Standard White'),

  davinci: z.boolean().default(false),
  tuttonero: z.boolean().default(false),
  keylock: z.boolean().default(false),
  kicklock: z.boolean().default(false),
  topbolt: z.boolean().default(false),
  petmesh: z.boolean().default(false),
  selectedLock: z.string().max(120).nullable().default(null),
  miniBlinds: z.enum(['none', 'white', 'color']).default('none'),

  brickmold: z.string().max(64).default('0'),
  jambExtension: z.union([z.string().max(64), z.number()]).default('0'),

  grillStyle: z.enum(['none', 'muntin', 'georgian', 'slimline', 'sdl']).default('none'),
  grillCols: z.coerce.number().int().min(1).max(12).default(2),
  grillRows: z.coerce.number().int().min(1).max(12).default(2),

  // Shaped transoms store area (4..28 sq ft) in transomSize; rectangular transoms store height in transomHeightInches (10..48")
  transomSize: z.coerce.number().min(0).max(48).default(0),
  transomHeightInches: z.coerce.number().min(0).max(48).default(0),
  transomSpan: z.enum(['door-only', 'full-unit']).default('door-only'),
  transomGlass: z.enum(['base', 'loe366', 'loei89', 'triple']).default('base'),
  transomPrivacy: z.boolean().default(false),
  transomSplit: z.boolean().default(false),
  transomShape: z.string().max(48).default('rectangular'),
  transomLegHeight: z.coerce.number().min(0).max(100).optional(),
  transomLegMode: z.enum(['percent', 'inches']).optional(),
  transomLegInches: z.coerce.number().min(0).max(48).optional(),
  transomFinish: z
    .enum(['frameAndStop', 'nailingFin', 'drywallReturn', 'brickmoldExt', 'vinylCasing'])
    .optional(),

  selectedGlazing: z.string().max(160).nullable().default(null),

  sideliteQuantity: z.coerce.number().int().min(0).max(2).default(0) as unknown as z.ZodType<0 | 1 | 2>,
  sidelitePosition: z.enum(['left', 'right']).default('left'),
  sideliteSize: z.coerce.number().min(0).max(44).default(8),
  sideliteWidthInches: z.coerce
    .number()
    .int()
    .min(12)
    .max(120)
    .optional()
    .describe('Width of each sidelite in whole inches (both sidelites share the same width when sideliteQuantity is 2). Billed sq ft tier is derived from door height.'),
  sideliteGlass: z.enum(['baseLowE', 'loe366', 'loei89', 'triple', 'tinted']).default('baseLowE'),

  discountValue: z.coerce.number().min(0).max(100000).default(0),
  discountType: z.enum(['percent', 'dollar']).default('percent'),
  surchargeValue: z.coerce.number().min(0).max(100000).default(0),
  surchargeType: z.enum(['percent', 'dollar']).default('dollar'),

  notes: z.string().max(4000).optional(),
  quoteName: z.string().max(200).optional(),
  customerName: z.string().max(200).optional(),
  customerEmail: z.string().max(200).optional(),
  customerPhone: z.string().max(60).optional(),
  customerAddress: z.string().max(300).optional(),
  customerCity: z.string().max(120).optional(),
  customerProvince: z.string().max(60).optional(),
  customerPostalCode: z.string().max(30).optional(),
});

export const DoorConfigSchema = DoorConfigBaseSchema.refine(
  (cfg) => !(cfg.discountType === 'percent' && cfg.discountValue > 100),
  {
    message: 'Percentage discount cannot exceed 100%',
    path: ['discountValue'],
  }
);

function buildAiDoorOptionJsonSchema(): Record<string, unknown> {
  const raw = z.toJSONSchema(DoorConfigBaseSchema, {
    target: 'draft-7',
    unrepresentable: 'any',
  }) as Record<string, unknown>;
  const { $schema: _ignored, ...rest } = raw;
  // Hide legacy sideliteSize (sq ft) from AI tool schema so Dalibor outputs sideliteWidthInches
  if (rest.properties && typeof rest.properties === 'object') {
    const props = { ...(rest.properties as Record<string, unknown>) };
    delete props.sideliteSize;
    rest.properties = props;
  }
  if (Array.isArray(rest.required)) {
    rest.required = rest.required.filter((k) => k !== 'sideliteSize');
  }
  return rest;
}

export const AI_DOOR_OPTION_JSON_SCHEMA: Readonly<Record<string, unknown>> = Object.freeze(
  buildAiDoorOptionJsonSchema()
);

export const MAX_QUOTE_OPTIONS = 100;
export const MAX_COPY_TARGETS = 20;
export const PDF_GET_OPTIONS_THRESHOLD = 12;

export const OptionTabInputSchema = z.object({
  tabId: z.string().max(80).optional(),
  tabName: z.string().min(1).max(120).default('Option 1'),
  optionNotes: z.string().max(4000).optional(),
  config: DoorConfigSchema,
});

export const DUPLICATED_QUOTE_META_KEYS = [
  'quoteName',
  'customerName',
  'customerEmail',
  'customerPhone',
  'customerAddress',
  'customerCity',
  'customerProvince',
  'customerPostalCode',
  'notes',
] as const;

/**
 * Strips quote-level metadata fields duplicated onto individual option tab configs
 * so both wire payloads and stored JSONB stay compact.
 */
export function stripDuplicatedQuoteMeta<T extends Record<string, unknown>>(cfg: T): Partial<T> {
  const clone: Record<string, unknown> = { ...cfg };
  for (const key of DUPLICATED_QUOTE_META_KEYS) {
    delete clone[key];
  }
  return clone as Partial<T>;
}

export const SaveQuotePayloadSchema = z.object({
  clientId: z.string().uuid().optional(),
  quoteName: z.string().max(200).optional().nullable(),
  customerName: z.string().max(200).optional().nullable(),
  email: z.string().max(200).optional().nullable(),
  phone: z.string().max(60).optional().nullable(),
  address: z.string().max(300).optional().nullable(),
  city: z.string().max(120).optional().nullable(),
  province: z.string().max(60).optional().nullable(),
  postalCode: z.string().max(30).optional().nullable(),
  notes: z.string().max(4000).optional().nullable(),
  status: z.enum(['draft', 'saved']).default('saved'),
  expectedUpdatedAt: z.string().max(80).optional().nullable(),
  expectedVersion: z.coerce.number().int().min(1).optional().nullable(),
  sessionId: z.string().min(1).max(120).optional().nullable(),
  lockEpoch: z.coerce.number().int().min(1).optional().nullable(),
  options: z.array(OptionTabInputSchema).min(1).max(MAX_QUOTE_OPTIONS).optional(),
});

export const CopyLineItemToQuotesSchema = z.object({
  targetQuoteIds: z.array(z.string().uuid()).min(1).max(MAX_COPY_TARGETS),
  position: z.coerce.number().int().min(1).max(MAX_QUOTE_OPTIONS + 1).optional().nullable(),
  option: OptionTabInputSchema,
});

export const PDF_CHUNK_SIZE = 15;
export const PDF_CHUNK_THRESHOLD = 20;
export const PDF_VALIDITY_TEXT = 'This quote is valid for 14 days from issue date.';

export const QuotePdfPostSchema = z.object({
  optionIds: z.array(z.string().min(1).max(80)).min(1).max(MAX_QUOTE_OPTIONS).optional(),
  allOptionIds: z.array(z.string().min(1).max(80)).min(1).max(MAX_QUOTE_OPTIONS).optional(),
  includePricing: z.boolean().optional(),
  includeRepName: z.boolean().optional(),
  chunkIndex: z.coerce.number().int().min(0).max(20).optional(),
  totalChunks: z.coerce.number().int().min(1).max(20).optional(),
  optionOffset: z.coerce.number().int().min(0).max(MAX_QUOTE_OPTIONS).optional(),
  totalOptionsCount: z.coerce.number().int().min(1).max(MAX_QUOTE_OPTIONS).optional(),
  suppressFooter: z.boolean().optional(),
});

export const ReassignQuoteSchema = z.object({
  targetUserId: z.string().uuid(),
});

export const SupportedLanguageCodeSchema = z
  .string()
  .trim()
  .transform((val, ctx) => {
    const canonical = normalizeSupportedLanguageCode(val);
    if (!canonical) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Unsupported language code' });
      return z.NEVER;
    }
    return canonical;
  });

export const UpdateOwnProfileSchema = z
  .object({
    fullName: z.string().trim().max(120).nullable().optional(),
    preferredLanguage: SupportedLanguageCodeSchema.nullable().optional(),
  })
  .refine((data) => data.fullName !== undefined || data.preferredLanguage !== undefined, {
    message: 'Provide fullName or preferredLanguage to update',
  });

export const QuotePresenceHeartbeatSchema = z.object({
  sessionId: z.string().trim().min(4).max(120),
  wantsLock: z.boolean().optional().default(true),
});

export const QuoteLockActionSchema = z.object({
  sessionId: z.string().trim().min(4).max(120),
  action: z.enum(['release', 'leave', 'request_takeover', 'approve_takeover', 'deny_takeover', 'force_takeover']),
});

export const QuoteLeaveSchema = z.object({
  sessionId: z.string().trim().min(4).max(120),
});

export interface QuotePresenceViewer {
  userId: string;
  fullName: string | null;
  sessionCount: number;
  lastSeenAt: string;
  isSelf: boolean;
}

export interface QuoteLockInfo {
  quoteId: string;
  holderUserId: string;
  holderName: string | null;
  holderType: 'human' | 'ai';
  conversationId: string | null;
  lockEpoch: number;
  acquiredAt: string;
  expiresAt: string;
  takeoverRequestedBy: string | null;
  takeoverRequestedName: string | null;
  isTakeoverRequester: boolean;
  takeoverRequestedAt: string | null;
  takeoverAutoApproveAt: string | null;
}

export interface QuoteRecentVisitor {
  userId: string;
  fullName: string | null;
  lastVisitedAt: string;
  leftAt: string | null;
}

export interface QuotePresenceSnapshot {
  serverNow: string;
  canEdit: boolean;
  isHolder: boolean;
  isSameUserOtherTab: boolean;
  lock: QuoteLockInfo | null;
  viewers: QuotePresenceViewer[];
  recentVisitors?: QuoteRecentVisitor[];
}

export const UpdateQuoteMetaSchema = z.object({
  quote_name: z.string().min(1).max(200).optional(),
  customer_name: z.string().max(200).optional().nullable(),
  email: z.string().max(200).optional().nullable(),
  phone: z.string().max(60).optional().nullable(),
  address: z.string().max(300).optional().nullable(),
  city: z.string().max(120).optional().nullable(),
  province: z.string().max(60).optional().nullable(),
  postal_code: z.string().max(30).optional().nullable(),
  notes: z.string().max(4000).optional().nullable(),
  status: z.enum(['draft', 'saved']).optional(),
  expectedUpdatedAt: z.string().max(80).optional().nullable(),
  expectedVersion: z.coerce.number().int().min(1).optional().nullable(),
  sessionId: z.string().min(1).max(120).optional().nullable(),
  lockEpoch: z.coerce.number().int().min(1).optional().nullable(),
});

export const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(1).max(256),
});

export const ActiveDoorSeriesEnum = z.enum(['Capri', 'Amalfi']);

export const CreateUserSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8).max(256),
  role: z.enum(['user', 'admin', 'sysadmin']).default('user'),
  allowedSeries: z.array(ActiveDoorSeriesEnum).min(1).optional(),
  company_id: z.string().uuid().optional(),
});

export const UpdateUserSchema = z.object({
  email: z.string().email().optional(),
  password: z.string().min(8).max(256).optional(),
  role: z.enum(['user', 'admin', 'sysadmin']).optional(),
  allowedSeries: z.array(ActiveDoorSeriesEnum).min(1).optional(),
});

export const UpdateUserAccessSchema = z.object({
  allowedSeries: z.array(ActiveDoorSeriesEnum).min(1, 'At least one product series must be enabled'),
});

export const SupportMessageSchema = z
  .object({
    body: z.string().trim().max(4000, 'Message cannot exceed 4,000 characters').default(''),
    threadUserId: z.string().uuid().optional(),
    replyToId: z.string().uuid().nullable().optional(),
    attachmentIds: z.array(z.string().uuid()).max(5, 'At most 5 attachments per message').optional(),
  })
  .refine(
    (data) => data.body.length > 0 || (Array.isArray(data.attachmentIds) && data.attachmentIds.length > 0),
    { message: 'Message cannot be empty' }
  );

export const SupportEditMessageSchema = z.object({
  body: z.string().trim().min(1, 'Message cannot be empty').max(4000, 'Message cannot exceed 4,000 characters'),
});

export const SupportThreadStatusSchema = z.object({
  status: z.enum(['open', 'resolved']),
});

export const SupportAttachmentSignSchema = z.object({
  threadUserId: z.string().uuid().optional(),
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.enum([
    'application/pdf',
    'image/jpeg',
    'image/png',
    'image/webp',
    'image/gif',
    'audio/webm',
    'audio/mp4',
    'audio/mpeg',
    'audio/ogg',
    'audio/wav',
  ]),
  sizeBytes: z.coerce.number().int().positive().max(26_214_400),
  durationSec: z.coerce.number().min(0).max(3600).nullable().optional(),
});

export const SupportTranslateSchema = z.object({
  targetLang: SupportedLanguageCodeSchema,
});

export const SupportMarkReadSchema = z.object({
  threadUserId: z.string().uuid().optional(),
});

export const VaultDraftUpdateSchema = z.object({
  patch: CatalogPatchSchema,
  changeSummary: z.string().max(500).optional().default(''),
  expectedUpdatedAt: z.string().max(80).nullable().optional(),
});

export const VaultPublishSchema = z.object({
  changeSummary: z.string().max(500).optional(),
  expectedUpdatedAt: z.string().max(80).nullable().optional(),
});

export const VaultRollbackSchema = z.object({
  targetVersion: z.coerce.number().int().min(0),
  changeSummary: z.string().max(500).optional(),
});

export const VaultDocUpsertSchema = z.object({
  title: z.string().trim().min(1).max(200),
  contentMd: z.string().max(20000),
  specsJson: z.record(z.string(), z.unknown()).optional().default({}),
});

export const AddressSuggestionsSchema = z.object({
  input: z.string().max(300).optional(),
  sessionToken: z.string().max(128).optional(),
});

export const AddressDetailsSchema = z.object({
  placeId: z.string().regex(PLACE_ID_REGEX, 'Invalid Google Place ID'),
  sessionToken: z.string().max(128).optional(),
});

export const AgentChatSchema = z.object({
  message: z.string().min(1).max(4000),
  quoteId: z.string().uuid().optional(),
  history: z
    .array(
      z.object({
        role: z.enum(['user', 'assistant']),
        content: z.string().max(4000),
      })
    )
    .max(20)
    .default([]),
});

export const AgentConfirmSchema = z.object({
  mode: z.enum(['save', 'link', 'pdf']),
  includePricing: z.boolean().optional().default(true),
  sessionId: z.string().min(1).max(120).optional().nullable(),
  lockEpoch: z.coerce.number().int().min(1).optional().nullable(),
});

export const AgentRevertSchema = z.object({
  sessionId: z.string().min(1).max(120).optional().nullable(),
  lockEpoch: z.coerce.number().int().min(1).optional().nullable(),
});

export interface NormalizedStoredQuote {
  id: string;
  userId: string;
  createdBy: string;
  assignedTo: string;
  series: DoorSeries;
  status: 'draft' | 'saved';
  quoteName: string;
  customerName: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  province: string;
  postalCode: string;
  notes: string;
  savedTotal: number;
  savedCatalogVersion: string;
  createdAt: string | null;
  updatedAt: string | null;
  version: number;
  options: Array<{
    tabId: string;
    tabName: string;
    optionNotes?: string;
    config: QuoteConfig;
    savedPriceBreakdown?: PriceBreakdown;
  }>;
}

function migrateLegacyOptionConfig(
  optCfg: Record<string, unknown>,
  optDefault: QuoteConfig,
  optSeries: 'Capri' | 'Amalfi'
): QuoteConfig {
  const merged: Record<string, unknown> = {
    ...optDefault,
    ...optCfg,
    activeSeries: optSeries,
  };

  // Idempotent migration of legacy rectangular transomSize (sq ft) -> transomHeightInches
  const shape = String(merged.transomShape || 'rectangular');
  const explicitHeight = Number(optCfg.transomHeightInches || 0);
  const legacyTransomSize = Number(optCfg.transomSize || 0);

  if (shape === 'rectangular' && explicitHeight <= 0 && legacyTransomSize > 0) {
    const activeW = merged.isCustom ? Number(merged.customW || 71.5) : Number(merged.standardW || 71.5);
    const estInches = Math.round(((legacyTransomSize * 144) / Math.max(36, activeW)) * 2) / 2;
    merged.transomHeightInches = Math.min(48, Math.max(10, estInches));
    merged.transomSize = 0;
  } else if (shape === 'rectangular') {
    // Keep rectangular transomSize cleared once migrated so re-normalization is idempotent
    merged.transomSize = 0;
  }

  const parsed = DoorConfigSchema.safeParse(merged);
  return (parsed.success ? parsed.data : optDefault) as QuoteConfig;
}

/**
 * Normalizes all 3 historical public.quotes row shapes:
 *  1) Multi-option rows (options[] JSONB)
 *  2) Legacy flat single-option rows (config JSONB with door fields)
 *  3) Placeholder rows from POST /api/quotes (config: { notes }, options: null)
 */
export function normalizeStoredQuote(row: Record<string, unknown>): NormalizedStoredQuote {
  const seriesRaw = String(row.series || 'Capri');
  const series: 'Capri' | 'Amalfi' = seriesRaw === 'Amalfi' ? 'Amalfi' : 'Capri';
  const baseDefault = createDefaultQuoteConfig(series);

  const rawOptions = Array.isArray(row.options) ? row.options : null;
  const rawConfig = (row.config && typeof row.config === 'object' ? row.config : {}) as Record<string, unknown>;

  let normalizedOptions: NormalizedStoredQuote['options'] = [];

  if (rawOptions && rawOptions.length > 0) {
    normalizedOptions = rawOptions.map((item, idx) => {
      const opt = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      const optCfg = (opt.config && typeof opt.config === 'object' ? opt.config : opt.data || {}) as Record<string, unknown>;
      const optSeries: 'Capri' | 'Amalfi' =
        optCfg.activeSeries === 'Amalfi'
          ? 'Amalfi'
          : optCfg.activeSeries === 'Capri'
            ? 'Capri'
            : series;
      const optDefault = createDefaultQuoteConfig(optSeries);
      return {
        tabId: String(opt.tabId || opt.id || `opt-${idx + 1}`),
        tabName: String(opt.tabName || opt.name || `Option ${idx + 1}`),
        optionNotes: typeof opt.optionNotes === 'string' ? opt.optionNotes : typeof opt.notes === 'string' ? opt.notes : undefined,
        config: migrateLegacyOptionConfig(optCfg, optDefault, optSeries),
        savedPriceBreakdown: opt.priceBreakdown as PriceBreakdown | undefined,
      };
    });
  } else if (rawConfig.panels || rawConfig.standardW || rawConfig.customW) {
    const singleSeries: 'Capri' | 'Amalfi' =
      rawConfig.activeSeries === 'Amalfi'
        ? 'Amalfi'
        : rawConfig.activeSeries === 'Capri'
          ? 'Capri'
          : series;
    const singleDefault = createDefaultQuoteConfig(singleSeries);
    normalizedOptions = [
      {
        tabId: 'opt-1',
        tabName: 'Option 1',
        optionNotes: typeof rawConfig.notes === 'string' ? rawConfig.notes : undefined,
        config: migrateLegacyOptionConfig(rawConfig, singleDefault, singleSeries),
        savedPriceBreakdown: row.price_breakdown as PriceBreakdown | undefined,
      },
    ];
  } else {
    normalizedOptions = [
      {
        tabId: 'opt-1',
        tabName: 'Option 1',
        config: baseDefault,
      },
    ];
  }

  return {
    id: String(row.id || ''),
    userId: String(row.user_id || ''),
    createdBy: String(row.created_by || row.user_id || ''),
    assignedTo: String(row.assigned_to || row.user_id || ''),
    series,
    status: row.status === 'draft' ? 'draft' : 'saved',
    quoteName: String(row.quote_name || ''),
    customerName: String(row.customer_name || ''),
    email: String(row.email || ''),
    phone: String(row.phone || ''),
    address: String(row.address || ''),
    city: String(row.city || ''),
    province: String(row.province || ''),
    postalCode: String(row.postal_code || ''),
    notes: String(row.notes || rawConfig.notes || ''),
    savedTotal: Number(row.saved_total ?? row.total ?? 0),
    savedCatalogVersion: String(row.catalog_version || CATALOG_VERSION),
    createdAt: row.created_at ? String(row.created_at) : null,
    updatedAt: row.updated_at ? String(row.updated_at) : null,
    version: row.version !== undefined && row.version !== null ? Number(row.version) : 1,
    options: normalizedOptions,
  };
}

/**
 * Extensible product type identifier for multi-product Oraculus quotes.
 * Currently `'sliding_door'`; future product lines (windows, entry doors, etc.) append here.
 */
export type ProductType = 'sliding_door' | (string & {});

export const PRODUCT_TYPE_LABELS: Record<string, string> = {
  sliding_door: 'Sliding Door',
};

export function getProductTypeLabel(productType: string): string {
  return PRODUCT_TYPE_LABELS[productType] || productType.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Compact visual subset of QuoteConfig required to render an accurate SVG thumbnail
 * without sending full pricing/notes/metadata payloads over GET /api/quotes.
 */
export type DoorVisualSpec = Pick<
  QuoteConfig,
  | 'activeSeries'
  | 'panels'
  | 'operation'
  | 'isCustom'
  | 'standardW'
  | 'standardH'
  | 'customW'
  | 'customH'
  | 'exteriorColor'
  | 'interiorColor'
  | 'tuttonero'
  | 'miniBlinds'
  | 'selectedGlazing'
  | 'grillStyle'
  | 'grillCols'
  | 'grillRows'
  | 'transomSize'
  | 'transomHeightInches'
  | 'transomSpan'
  | 'transomShape'
  | 'transomPrivacy'
  | 'transomSplit'
  | 'transomLegHeight'
  | 'transomLegMode'
  | 'transomLegInches'
  | 'sideliteQuantity'
  | 'sidelitePosition'
  | 'sideliteSize'
  | 'sideliteWidthInches'
  | 'sideliteGlass'
>;

export interface QuoteProductPreviewItem {
  optionId: string;
  label: string;
  productType: ProductType;
  series: string;
  quantity: number;
  panelsLabel?: string;
  dimensionsLabel?: string;
  visualSpec?: DoorVisualSpec;
  imageUrl?: string | null;
}

function pickDoorVisualSpec(cfg: QuoteConfig): DoorVisualSpec {
  return {
    activeSeries: cfg.activeSeries,
    panels: cfg.panels,
    operation: cfg.operation,
    isCustom: cfg.isCustom,
    standardW: cfg.standardW,
    standardH: cfg.standardH,
    customW: cfg.customW,
    customH: cfg.customH,
    exteriorColor: cfg.exteriorColor,
    interiorColor: cfg.interiorColor,
    tuttonero: cfg.tuttonero,
    miniBlinds: cfg.miniBlinds,
    selectedGlazing: cfg.selectedGlazing,
    grillStyle: cfg.grillStyle,
    grillCols: cfg.grillCols,
    grillRows: cfg.grillRows,
    transomSize: cfg.transomSize,
    transomHeightInches: cfg.transomHeightInches,
    transomSpan: cfg.transomSpan,
    transomShape: cfg.transomShape,
    transomPrivacy: cfg.transomPrivacy,
    transomSplit: cfg.transomSplit,
    transomLegHeight: cfg.transomLegHeight,
    transomLegMode: cfg.transomLegMode,
    transomLegInches: cfg.transomLegInches,
    sideliteQuantity: cfg.sideliteQuantity,
    sidelitePosition: cfg.sidelitePosition,
    sideliteSize: cfg.sideliteSize,
    sideliteWidthInches: cfg.sideliteWidthInches,
    sideliteGlass: cfg.sideliteGlass,
  };
}

/**
 * Extracts up to `maxItems` compact product preview items from a raw public.quotes row
 * for fast hover-card and summary rendering without exposing raw config/options JSONB.
 */
export function extractQuoteProductPreviews(
  row: Record<string, unknown>,
  maxItems = 4
): QuoteProductPreviewItem[] {
  const normalized = normalizeStoredQuote(row);
  const rawOptions = Array.isArray(row.options) ? (row.options as Array<Record<string, unknown>>) : null;

  return normalized.options.slice(0, Math.max(1, maxItems)).map((opt, idx) => {
    const cfg = opt.config;
    const rawOpt = rawOptions?.[idx];
    const productType: ProductType =
      typeof rawOpt?.productType === 'string' && rawOpt.productType.trim()
        ? rawOpt.productType.trim()
        : 'sliding_door';
    const imageUrl =
      typeof rawOpt?.imageUrl === 'string' && /^(\/|https?:\/\/)/i.test(rawOpt.imageUrl.trim())
        ? rawOpt.imageUrl.trim()
        : null;

    const w = cfg.isCustom ? cfg.customW : cfg.standardW;
    const h = cfg.isCustom ? cfg.customH : cfg.standardH;

    return {
      optionId: opt.tabId,
      label: opt.tabName,
      productType,
      series: cfg.activeSeries,
      quantity: Math.max(1, Math.trunc(Number(cfg.doorQuantity) || 1)),
      panelsLabel: `${cfg.panels}P`,
      dimensionsLabel: `${formatArchitecturalInches(w)} × ${formatArchitecturalInches(h)}`,
      visualSpec: productType === 'sliding_door' ? pickDoorVisualSpec(cfg) : undefined,
      imageUrl,
    };
  });
}

/**
 * Extracts the ordered unique list of product series present across all options in a quote row.
 */
export function extractQuoteSeriesList(row: Record<string, unknown>): string[] {
  const normalized = normalizeStoredQuote(row);
  const seen = new Set<string>();
  const list: string[] = [];
  for (const opt of normalized.options) {
    const s = opt.config.activeSeries;
    if (s && !seen.has(s)) {
      seen.add(s);
      list.push(s);
    }
  }
  return list.length > 0 ? list : [normalized.series];
}

// ============================================================================
// Internal Team Chat, Quote Read-Shares, Hybrid Inbox & Realtime Contracts
// ============================================================================

export const ChatCreateDmSchema = z.object({
  targetUserId: z.string().uuid(),
});

export const ChatCreateGroupSchema = z.object({
  name: z.string().trim().min(1).max(80),
  memberIds: z.array(z.string().uuid()).min(1).max(50),
});

export const ChatUpdateGroupSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  addMemberIds: z.array(z.string().uuid()).max(50).optional(),
  removeMemberId: z.string().uuid().optional(),
  transferOwnerId: z.string().uuid().optional(),
});

export const ChatQuoteShareInputSchema = z.object({
  quoteId: z.string().uuid(),
  mode: z.enum(['live_card', 'pdf_snapshot']),
  grantReadAccess: z.boolean().optional().default(false),
  includePricing: z.boolean().optional().default(true),
});

export type ChatQuoteShareInput = z.infer<typeof ChatQuoteShareInputSchema>;

export const ChatSendMessageSchema = z
  .object({
    body: z.string().trim().max(4000).optional().default(''),
    replyToId: z.string().uuid().optional().nullable(),
    attachmentIds: z.array(z.string().uuid()).max(6).optional().default([]),
    mentionedUserIds: z.array(z.string().uuid()).max(25).optional().default([]),
    quoteShare: ChatQuoteShareInputSchema.optional().nullable(),
    quoteShares: z.array(ChatQuoteShareInputSchema).max(5).optional().default([]),
  })
  .refine(
    (d) =>
      d.body.length > 0 ||
      d.attachmentIds.length > 0 ||
      Boolean(d.quoteShare) ||
      d.quoteShares.length > 0,
    { message: 'Message must include text, an attachment, or a shared quote' }
  );

export const ChatEditMessageSchema = z.object({
  body: z.string().trim().min(1).max(4000),
});

export const ChatMarkReadSchema = z.object({
  lastReadSeq: z.coerce.number().int().min(0).optional(),
});

export const ChatMuteRoomSchema = z.object({
  mutedUntil: z.string().datetime().nullable(),
});

export const ChatAttachmentInitSchema = z.object({
  roomId: z.string().uuid(),
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.string().trim().min(3).max(120),
  sizeBytes: z.coerce.number().int().min(1).max(10 * 1024 * 1024),
  durationSec: z.coerce.number().min(0).max(300).optional().nullable(),
});

export const ChatTranslateSchema = z.object({
  targetLang: SupportedLanguageCodeSchema,
});

export const QuoteReadShareGrantSchema = z.object({
  scopeType: z.enum(['user', 'room']),
  granteeUserId: z.string().uuid().optional(),
  roomId: z.string().uuid().optional(),
});

export const NotificationPreferencesSchema = z.object({
  inAppMentions: z.boolean().optional(),
  inAppDms: z.boolean().optional(),
  inAppQuoteEvents: z.boolean().optional(),
  inAppAccountEvents: z.boolean().optional(),
  inAppGlobalUpdates: z.boolean().optional(),
  emailEnabled: z.boolean().optional(),
  emailMentions: z.boolean().optional(),
  emailDms: z.boolean().optional(),
  emailQuoteEvents: z.boolean().optional(),
  emailAccountEvents: z.boolean().optional(),
  emailGlobalUpdates: z.boolean().optional(),
});

export type NotificationCategory =
  | 'mention'
  | 'dm'
  | 'support'
  | 'quote_assigned'
  | 'quote_updated'
  | 'quote_pdf'
  | 'quote_shared'
  | 'account_access'
  | 'system';

export type ActivityCategory =
  | 'vault_updated'
  | 'announcement'
  | 'quote_created'
  | 'quote_updated'
  | 'quote_assigned'
  | 'quote_pdf'
  | 'quote_shared'
  | 'user_created'
  | 'user_updated'
  | 'user_disabled';

export interface NotificationPreferencesDTO {
  inAppMentions: boolean;
  inAppDms: boolean;
  inAppQuoteEvents: boolean;
  inAppAccountEvents: boolean;
  inAppGlobalUpdates: boolean;
  emailEnabled: boolean;
  emailMentions: boolean;
  emailDms: boolean;
  emailQuoteEvents: boolean;
  emailAccountEvents: boolean;
  emailGlobalUpdates: boolean;
}

export interface ChatDirectoryUser {
  id: string;
  email: string;
  fullName: string | null;
  firstName: string;
  role: UserRole;
  allowedSeries: ActiveDoorSeries[];
  isActive: boolean;
}

export interface ChatQuoteCardDTO {
  quoteId: string;
  shareId: string | null;
  accessible: boolean;
  revoked: boolean;
  canEdit: boolean;
  grantedByName: string | null;
  quoteName: string | null;
  shortId: string | null;
  customerName: string | null;
  total: number | null;
  optionCount: number;
  seriesList: string[];
  updatedAt: string | null;
  productPreviews: QuoteProductPreviewItem[];
}

export interface ChatAttachmentDTO {
  id: string;
  messageId: string | null;
  fileName: string;
  mimeType: string;
  kind: 'image' | 'pdf' | 'file' | 'audio';
  sizeBytes: number;
  durationSec: number | null;
  transcriptText: string | null;
  detectedLang: string | null;
  contentUrl: string;
  createdAt: string;
}

export interface LinkPreviewDTO {
  url: string;
  hostname: string;
  pathname: string;
  title: string;
  description: string | null;
  image: string | null;
  siteName: string | null;
  favicon: string | null;
}

export interface RealtimeHubEvent {
  type:
    | 'chat_message'
    | 'chat_message_updated'
    | 'chat_room_updated'
    | 'notification_new'
    | 'activity_new'
    | 'support_updated'
    | 'quote_access_revoked'
    | 'session_policy_changed'
    | 'force_disconnect'
    | 'pong';
  roomId?: string;
  quoteId?: string;
  messageId?: string;
  seq?: number;
  reason?: string;
  ts: string;
}
