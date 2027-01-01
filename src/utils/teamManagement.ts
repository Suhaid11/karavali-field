/**
 * Phase 5.12 — Pure Team Management, Salesman Approval Lifecycle & Navigation Mode Helpers.
 *
 * Pure and dependency-free so unit tests verify:
 * - Multi-Admin equal-authority summaries
 * - Salesman approval lifecycle (`pending_approval` | `active` | `suspended` | `rejected`)
 * - Scalable 10+, 25+, 50+ Salesman filtering & pagination with zero hard cap
 * - Persisted Google Maps travel mode preference (`driving` | `two-wheeler` | `walking`)
 */

import type { AppUser, RoutePlan, UserAccountStatus, UserProfileRole } from '../types.ts';
import type { GoogleMapsTravelMode } from './googleMapsNavigation.ts';

export type SalesmanFilterTab = 'active' | 'pending_approval' | 'suspended' | 'rejected';

export interface TeamOverviewSummary {
  totalUsers: number;
  totalAdmins: number;
  activeAdmins: number;
  totalSalesmen: number;
  activeSalesmen: number;
  pendingSalesmen: number;
  pendingUnassigned: number;
  pendingAccessCount: number;
  suspendedSalesmen: number;
  rejectedSalesmen: number;
  unassignedActiveSalesmen: number;
  totalAssignedRoutes: number;
  routesBySalesmanUid: Record<string, RoutePlan[]>;
}

export interface PaginatedResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
}

export const NAV_TRAVEL_MODE_STORAGE_KEY = 'beatadda_nav_travel_mode';
export const NAV_TRAVEL_MODE_EVENT = 'karavali:nav-travel-mode-changed';
export const DEFAULT_TEAM_PAGE_SIZE = 10;

const VALID_ACCOUNT_STATUSES: ReadonlySet<string> = new Set<UserAccountStatus>([
  'pending_approval',
  'active',
  'suspended',
  'rejected',
]);

const VALID_TRAVEL_MODES: ReadonlySet<string> = new Set<GoogleMapsTravelMode>([
  'driving',
  'two-wheeler',
  'walking',
]);

/**
 * Resolves the canonical lifecycle status for a user record, preserving full
 * backward compatibility with legacy Phase 5.10 documents that only carry `active: boolean`
 * without an `accountStatus` field, and ensuring unassigned `role: 'pending'` users never
 * resolve as `active`.
 */
export function resolveUserAccountStatus(
  user: Pick<AppUser, 'active' | 'accountStatus' | 'role'>,
): UserAccountStatus {
  if (user.role === 'pending') {
    if (user.accountStatus === 'rejected') return 'rejected';
    if (user.accountStatus === 'suspended') return 'suspended';
    return 'pending_approval';
  }
  if (user.accountStatus && VALID_ACCOUNT_STATUSES.has(user.accountStatus)) {
    return user.accountStatus;
  }
  if (user.active) {
    return 'active';
  }
  return user.role === 'admin' ? 'suspended' : 'pending_approval';
}

export function normalizeAccountStatus(
  raw: unknown,
  fallbackActive: boolean,
  role: UserProfileRole,
): UserAccountStatus {
  const trimmed = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (role === 'pending') {
    if (trimmed === 'rejected') return 'rejected';
    if (trimmed === 'suspended') return 'suspended';
    return 'pending_approval';
  }
  if (trimmed && VALID_ACCOUNT_STATUSES.has(trimmed)) {
    return trimmed as UserAccountStatus;
  }
  if (fallbackActive) return 'active';
  return role === 'admin' ? 'suspended' : 'pending_approval';
}

/**
 * Maps routes to each assigned Salesman UID (supporting both single `salesmanUid`
 * and multi-salesman `salesmanUids`) and computes scalable team overview metrics.
 */
export function summarizeTeam(users: AppUser[], routes: RoutePlan[]): TeamOverviewSummary {
  const routesBySalesmanUid: Record<string, RoutePlan[]> = {};
  for (const route of routes) {
    const assigned = new Set<string>();
    if (route.salesmanUid) assigned.add(route.salesmanUid);
    if (Array.isArray(route.salesmanUids)) {
      for (const uid of route.salesmanUids) {
        if (uid) assigned.add(uid);
      }
    }
    for (const uid of assigned) {
      if (!routesBySalesmanUid[uid]) {
        routesBySalesmanUid[uid] = [];
      }
      routesBySalesmanUid[uid].push(route);
    }
  }

  let totalAdmins = 0;
  let activeAdmins = 0;
  let totalSalesmen = 0;
  let activeSalesmen = 0;
  let pendingSalesmen = 0;
  let pendingUnassigned = 0;
  let suspendedSalesmen = 0;
  let rejectedSalesmen = 0;
  let unassignedActiveSalesmen = 0;

  for (const user of users) {
    const status = resolveUserAccountStatus(user);
    if (user.role === 'admin') {
      totalAdmins += 1;
      if (status === 'active' && user.active) {
        activeAdmins += 1;
      }
    } else if (user.role === 'pending') {
      if (status === 'rejected') {
        rejectedSalesmen += 1;
      } else if (status === 'suspended') {
        suspendedSalesmen += 1;
      } else {
        pendingUnassigned += 1;
      }
    } else {
      totalSalesmen += 1;
      if (status === 'active' && user.active) {
        activeSalesmen += 1;
        if ((routesBySalesmanUid[user.uid]?.length ?? 0) === 0) {
          unassignedActiveSalesmen += 1;
        }
      } else if (status === 'pending_approval') {
        pendingSalesmen += 1;
      } else if (status === 'rejected') {
        rejectedSalesmen += 1;
      } else {
        suspendedSalesmen += 1;
      }
    }
  }

  return {
    totalUsers: users.length,
    totalAdmins,
    activeAdmins,
    totalSalesmen,
    activeSalesmen,
    pendingSalesmen,
    pendingUnassigned,
    pendingAccessCount: pendingUnassigned + pendingSalesmen,
    suspendedSalesmen,
    rejectedSalesmen,
    unassignedActiveSalesmen,
    totalAssignedRoutes: routes.length,
    routesBySalesmanUid,
  };
}

/**
 * Lists ALL pending organisation accounts awaiting Admin role assignment or approval:
 * - Unassigned generic Google sign-ins (`role: 'pending'`, `active: false`)
 * - Legacy/explicit Salesman pending registrations (`role: 'salesman'`, `active: false`,
 *   with or without an `accountStatus` field)
 * Sorted newest registration first, then alphabetically by display name.
 */
export function listPendingAccessUsers(users: AppUser[], searchQuery = ''): AppUser[] {
  const q = searchQuery.trim().toLowerCase();
  return users
    .filter((u) => {
      if (u.role === 'admin') return false;
      if (resolveUserAccountStatus(u) !== 'pending_approval') return false;
      if (!q) return true;
      return (
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.phone.toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      const aTs = a.createdAt ? Date.parse(a.createdAt) : 0;
      const bTs = b.createdAt ? Date.parse(b.createdAt) : 0;
      if (Number.isFinite(aTs) && Number.isFinite(bTs) && aTs !== bTs) {
        return bTs - aTs;
      }
      return a.displayName.localeCompare(b.displayName);
    });
}

/**
 * Separates organisation Admins (sorted alphabetically, active first) without
 * any primary/owner privilege hierarchy.
 */
export function listAdminsSorted(users: AppUser[]): AppUser[] {
  return users
    .filter((u) => u.role === 'admin')
    .sort((a, b) => {
      const aActive = resolveUserAccountStatus(a) === 'active' && a.active ? 0 : 1;
      const bActive = resolveUserAccountStatus(b) === 'active' && b.active ? 0 : 1;
      if (aActive !== bActive) return aActive - bActive;
      return a.displayName.localeCompare(b.displayName);
    });
}

/**
 * Filters non-Admin team members by lifecycle tab and free-text query across name, email, phone, and warehouse ID.
 * Includes unassigned `role: 'pending'` accounts under `pending_approval`, `suspended`, and `rejected`
 * so no registered account is ever hidden from Admin Team Management.
 */
export function filterSalesmen(
  users: AppUser[],
  tab: SalesmanFilterTab,
  searchQuery = '',
): AppUser[] {
  const q = searchQuery.trim().toLowerCase();
  return users
    .filter((u) => {
      if (u.role === 'admin') return false;
      if (tab === 'active' && u.role !== 'salesman') return false;
      const status = resolveUserAccountStatus(u);
      if (status !== tab) return false;
      if (!q) return true;
      return (
        u.displayName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.phone.toLowerCase().includes(q) ||
        (u.assignedWarehouseId ? u.assignedWarehouseId.toLowerCase().includes(q) : false)
      );
    })
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/**
 * Generic deterministic paginator — guarantees smooth scaling for 10, 20, 50, or 200+ Salesmen.
 */
export function paginateItems<T>(
  items: T[],
  requestedPage: number,
  pageSize = DEFAULT_TEAM_PAGE_SIZE,
): PaginatedResult<T> {
  const safePageSize = Math.max(1, Math.floor(pageSize));
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / safePageSize));
  const page = Math.min(Math.max(1, Math.floor(requestedPage)), totalPages);
  const startIndex = totalItems === 0 ? 0 : (page - 1) * safePageSize;
  const endIndex = Math.min(startIndex + safePageSize, totalItems);
  return {
    items: items.slice(startIndex, endIndex),
    page,
    pageSize: safePageSize,
    totalItems,
    totalPages,
    startIndex: totalItems === 0 ? 0 : startIndex + 1,
    endIndex,
  };
}

export function loadNavTravelMode(
  storage: Pick<Storage, 'getItem'> | null | undefined = typeof window !== 'undefined' ? window.localStorage : null,
): GoogleMapsTravelMode {
  try {
    const raw = storage?.getItem(NAV_TRAVEL_MODE_STORAGE_KEY);
    if (raw && VALID_TRAVEL_MODES.has(raw)) {
      return raw as GoogleMapsTravelMode;
    }
  } catch {
    // Ignore storage access restrictions
  }
  return 'driving';
}

export function saveNavTravelMode(
  mode: GoogleMapsTravelMode,
  storage: Pick<Storage, 'setItem'> | null | undefined = typeof window !== 'undefined' ? window.localStorage : null,
): GoogleMapsTravelMode {
  const safeMode: GoogleMapsTravelMode = VALID_TRAVEL_MODES.has(mode) ? mode : 'driving';
  try {
    storage?.setItem(NAV_TRAVEL_MODE_STORAGE_KEY, safeMode);
  } catch {
    // Ignore storage access restrictions
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    window.dispatchEvent(new CustomEvent(NAV_TRAVEL_MODE_EVENT, { detail: safeMode }));
  }
  return safeMode;
}
