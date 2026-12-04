// Shared types used by the storefront now and by the Worker API from Phase 3.

export type Lang = 'en' | 'my';

/** Text in both languages. Burmese must be Unicode (not Zawgyi). */
export type Localized = Record<Lang, string>;

export type Platform = 'lightroom' | 'resolve';

/** Partner who owns the product (drives revenue tracking later). */
export type PartnerId = 'partner_lightroom' | 'partner_resolve';

export interface Product {
  id: string;
  slug: string;
  platform: Platform;
  ownerPartnerId: PartnerId;
  name: Localized;
  tagline: Localized;
  description: Localized;
  /** Bullet list of what the customer receives. */
  includes: Localized[];
  /** e.g. "Lightroom Classic 10+, Lightroom mobile" */
  compatibility: Localized;
  fileFormats: string[];
  /** Integer MMK. Display only — the server recomputes prices at checkout. */
  priceMmk: number;
  salePriceMmk?: number;
  /** Preview images ("after" = graded), first one is the cover. */
  images: string[];
  /** Real "before" (ungraded) image for each entry of `images`, or null. Never faked. */
  beforeImages: (string | null)[];
  /** CSS colour used as the product's accent. */
  accent: string;
  isBundle: boolean;
  featured: boolean;
  /** Sample/test data flag — excluded from real reports. */
  isSample: boolean;
}

export interface CartLine {
  productId: string;
}

export type PaymentStatus = 'pending_verification' | 'approved' | 'rejected';
export type FulfillmentStatus = 'not_started' | 'email_queued' | 'email_sent';
