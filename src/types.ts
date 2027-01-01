export type UserRole = 'admin' | 'salesman';
export type UserProfileRole = UserRole | 'pending';
export type UserAccountStatus = 'pending_approval' | 'active' | 'suspended' | 'rejected';
export type ShopStatus = 'active' | 'inactive' | 'approved' | 'pending_approval' | 'rejected';
export type AddressStatus = 'resolved' | 'pending_geocode' | 'manual';
export type LanguageCode = 'en' | 'kn' | 'hi';
export type AuthMode = 'firebase' | 'preview';

export interface AppUser {
  uid: string;
  email: string;
  displayName: string;
  phone: string;
  role: UserProfileRole;
  active: boolean;
  accountStatus?: UserAccountStatus;
  organizationId?: string;
  assignedWarehouseId?: string;
  approvedByUid?: string;
  rejectionReason?: string;
  photoUrl?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface Shop {
  id: string;
  clientId: string;
  organizationId?: string;
  shopName: string;
  ownerName: string;
  phone: string;
  floorUnit: string;
  street: string;
  area: string;
  landmark: string;
  town: string;
  pinCode: string;
  lat: number;
  lng: number;
  gpsAccuracyM: number;
  addressStatus: AddressStatus;
  photoUrl: string;
  status: ShopStatus;
  createdByUid: string;
  createdByName: string;
  createdByRole: UserRole;
  approvedByUid: string;
  rejectionReason: string;
  remarks?: string;
  /** Primary route assigned to this shop (e.g., chosen during quick mobile Add Shop) */
  routeId?: string;
  /** Optional reverse-geocoded metadata (never blocks saving if absent) */
  displayAddress?: string;
  state?: string;
  placeCategory?: string;
  mapFeatureId?: string;
  createdAtMs: number;
  updatedAtMs: number;
  offlinePending?: boolean;
  /** Salesman UIDs whose currently assigned routes include this shop */
  assignedSalesmanUids?: string[];
}

export type RouteRepeat = 'weekly' | 'fortnightly' | 'monthly';

export type VisitStatus = 'open' | 'visited' | 'no_sale' | 'skipped';

export type VisitFlagReason =
  | 'far_from_shop'
  | 'poor_gps'
  | 'checkout_far_from_shop'
  | 'checkout_poor_gps';

export interface RoutePlan {
  id: string;
  organizationId?: string;
  name: string;
  salesmanUid: string;
  /** Optional multi-salesman assignments for shared routes (must include salesmanUid when set) */
  salesmanUids?: string[];
  salesmanName: string;
  shopIds: string[];
  /** 0 = Sun, 1 = Mon, ... 6 = Sat */
  weekdays: number[];
  repeat: RouteRepeat;
  /** YYYY-MM-DD in India time (Asia/Kolkata) */
  startDate: string;
  createdByUid: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface RouteDraft {
  id?: string;
  name: string;
  salesmanUid: string;
  salesmanName: string;
  shopIds: string[];
  weekdays: number[];
  repeat: RouteRepeat;
  startDate: string;
}

export interface VisitRecord {
  id: string;
  organizationId?: string;
  routeId: string;
  routeName: string;
  routeDate: string;
  shopId: string;
  shopName: string;
  shopOwnerName: string;
  shopArea: string;
  shopLat: number;
  shopLng: number;
  sequenceNumber: number;
  salesmanUid: string;
  salesmanName: string;
  status: VisitStatus;
  checkInAtMs: number | null;
  checkInLat: number | null;
  checkInLng: number | null;
  checkInAccuracyM: number | null;
  checkInDistanceM: number | null;
  checkOutAtMs: number | null;
  checkOutLat: number | null;
  checkOutLng: number | null;
  checkOutAccuracyM: number | null;
  checkOutDistanceM: number | null;
  flagged: boolean;
  flagReasons: VisitFlagReason[];
  flagReasonText: string;
  skipReason: string;
  noSaleReason: string;
  remark: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ActiveVisitLock {
  organizationId?: string;
  salesmanUid: string;
  visitId: string;
  routeId: string;
  shopId: string;
  shopName: string;
  startedAtMs: number;
}

export interface ShopDraft {
  id?: string;
  clientId: string;
  shopName: string;
  ownerName: string;
  phone: string;
  floorUnit: string;
  street: string;
  area: string;
  landmark: string;
  town: string;
  pinCode: string;
  lat: number;
  lng: number;
  gpsAccuracyM: number;
  addressStatus: AddressStatus;
  photoUrl: string;
  remarks?: string;
  routeId?: string;
  displayAddress?: string;
  state?: string;
  placeCategory?: string;
  mapFeatureId?: string;
  /** Temporary local compressed data URL before uploading online */
  localPhotoDataUrl?: string;
}

export interface FieldChangeEntry {
  field: string;
  oldValue: string;
  newValue: string;
}

export interface ShopChangeLog {
  id: string;
  organizationId?: string;
  shopId: string;
  shopName: string;
  changedByUid: string;
  changedByName: string;
  changedByRole: UserRole;
  changes: FieldChangeEntry[];
  changedAtMs: number;
}

export interface SaleEntry {
  id: string;
  organizationId?: string;
  visitId: string;
  routeId: string;
  routeName: string;
  routeDate: string;
  shopId: string;
  shopName: string;
  shopArea: string;
  salesmanUid: string;
  salesmanName: string;
  product: string;
  quantity: number;
  saleAmount: number;
  cashAmount: number;
  upiAmount: number;
  balanceAmount: number;
  remark: string;
  extraRemark: string;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface SaleEntryDraft {
  product: string;
  quantity: number;
  saleAmount: number;
  cashAmount: number;
  upiAmount: number;
  remark: string;
  extraRemark: string;
}

export interface SaleChangeLog {
  id: string;
  organizationId?: string;
  saleId: string;
  visitId: string;
  shopId: string;
  shopName: string;
  changedByUid: string;
  changedByName: string;
  changedByRole: UserRole;
  changes: FieldChangeEntry[];
  changedAtMs: number;
}

export interface GeocodeResult {
  street: string;
  area: string;
  landmark?: string;
  town: string;
  pinCode: string;
  displayName: string;
  attribution: string;
  configured?: boolean;
  cached?: boolean;
}

export interface NearbyDuplicate {
  shop: Shop;
  distanceM: number;
  reasons: ('nearby' | 'phone' | 'name')[];
  severity: 'high' | 'warn';
}
