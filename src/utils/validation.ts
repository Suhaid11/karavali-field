import type { ShopDraft } from '../types';
import { isValidCoordinates, normalizePhone } from './geo';

export interface ShopValidationErrors {
  shopName?: string;
  ownerName?: string;
  phone?: string;
  pinCode?: string;
  location?: string;
  routeId?: string;
}

export function generateClientId(prefix = 'shop'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '')}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function validateShopDraft(
  draft: ShopDraft,
  options?: { requireRoute?: boolean },
): ShopValidationErrors {
  const errors: ShopValidationErrors = {};
  const name = draft.shopName.trim();
  const owner = draft.ownerName.trim();
  const phoneRaw = draft.phone.trim();
  const digits = normalizePhone(phoneRaw);
  const pin = draft.pinCode.trim();

  if (name.length < 2 || name.length > 120) {
    errors.shopName = 'required_shop_name';
  }
  // Phase 5.5: ownerName and phone are optional for rapid mobile shop capture,
  // validated only when provided.
  if (owner.length > 0 && (owner.length < 2 || owner.length > 100)) {
    errors.ownerName = 'required_owner_name';
  }
  if (phoneRaw.length > 0 && (digits.length < 10 || digits.length > 13)) {
    errors.phone = 'invalid_phone';
  }
  if (pin.length > 0 && !/^\d{6}$/.test(pin)) {
    errors.pinCode = 'invalid_pin';
  }
  if (!isValidCoordinates(draft.lat, draft.lng) || (draft.lat === 0 && draft.lng === 0)) {
    errors.location = 'required_location';
  }
  if (options?.requireRoute && !(draft.routeId || '').trim()) {
    errors.routeId = 'required_route';
  }

  return errors;
}

export function sanitizeShopDraftForSave(draft: ShopDraft): ShopDraft {
  return {
    ...draft,
    clientId: draft.clientId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80) || generateClientId(),
    shopName: draft.shopName.trim().slice(0, 120),
    ownerName: draft.ownerName.trim().slice(0, 100),
    phone: draft.phone.replace(/[^0-9+\-\s]/g, '').trim().slice(0, 15),
    floorUnit: draft.floorUnit.trim().slice(0, 80),
    street: draft.street.trim().slice(0, 160),
    area: draft.area.trim().slice(0, 120),
    landmark: draft.landmark.trim().slice(0, 140),
    town: draft.town.trim().slice(0, 100),
    pinCode: draft.pinCode.replace(/\D/g, '').slice(0, 6),
    lat: Number(draft.lat.toFixed(6)),
    lng: Number(draft.lng.toFixed(6)),
    gpsAccuracyM: Math.max(0, Math.min(50000, Math.round(draft.gpsAccuracyM))),
    photoUrl: draft.photoUrl.trim().slice(0, 300),
    remarks: (draft.remarks || '').trim().slice(0, 500),
    routeId: (draft.routeId || '').trim().slice(0, 128) || undefined,
    displayAddress: (draft.displayAddress || '').trim().slice(0, 260) || undefined,
    state: (draft.state || '').trim().slice(0, 80) || undefined,
    placeCategory: (draft.placeCategory || '').trim().slice(0, 80) || undefined,
    mapFeatureId: (draft.mapFeatureId || '').trim().slice(0, 120) || undefined,
  };
}

export const SHOP_PHOTO_REF_PREFIX = 'firestore:shopPhotos/';

export function makeShopPhotoRef(shopId: string): string {
  return `${SHOP_PHOTO_REF_PREFIX}${shopId}`;
}

export function isShopPhotoRef(url: string): boolean {
  return url.startsWith(SHOP_PHOTO_REF_PREFIX);
}

export function isSafePhotoUrl(url: string): boolean {
  if (!url) return false;
  if (url.startsWith('data:image/jpeg;base64,') || url.startsWith('data:image/png;base64,')) return true;
  if (url.startsWith('https://')) return true;
  return false;
}
