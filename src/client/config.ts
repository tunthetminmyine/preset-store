// Store-wide settings for Phase 2. From Phase 4 the KBZPay details come from the admin settings in the database.
export const storeConfig = {
  /** Placeholder until the partners choose the store name (open question #5). */
  storeName: 'Preset Store',
  supportEmail: 'hello@taggerth.com',
  kbzpay: {
    accountName: 'To be provided',
    phone: '09 ••• ••• •••',
  },
  downloadLinkDays: 7,
} as const;
