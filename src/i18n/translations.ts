import type { LanguageCode } from '../types';

export interface Translations {
  appName: string;
  tagline: string;
  signInTitle: string;
  signInSubtitle: string;
  signInGoogle: string;
  tryPreview: string;
  previewNote: string;
  previewBanner: string;
  exitPreview: string;
  switchRole: string;
  adminRole: string;
  salesmanRole: string;
  shops: string;
  map: string;
  list: string;
  addShop: string;
  editShop: string;
  team: string;
  settings: string;
  approvals: string;
  all: string;
  approved: string;
  pendingApproval: string;
  rejected: string;
  searchPlaceholder: string;
  noShopsTitle: string;
  noShopsSubtitle: string;
  shopName: string;
  shopNamePlaceholder: string;
  ownerName: string;
  ownerNamePlaceholder: string;
  phone: string;
  phonePlaceholder: string;
  floorUnit: string;
  floorUnitPlaceholder: string;
  street: string;
  area: string;
  areaPlaceholder: string;
  landmark: string;
  landmarkPlaceholder: string;
  town: string;
  pinCode: string;
  locationSection: string;
  useCurrentLocation: string;
  gettingGps: string;
  gpsWatching: string;
  gpsBestLock: string;
  useThisPinNow: string;
  gpsSecondsLeft: string;
  retryGps: string;
  gpsAccuracyLabel: string;
  gpsWeakWarning: string;
  gpsGoodLabel: string;
  gpsDragHint: string;
  gpsPermissionDenied: string;
  gpsUnavailable: string;
  outsideBengaluruWarning: string;
  readFromMap: string;
  pleaseCheck: string;
  tileGuessNote: string;
  tileGuessEmpty: string;
  manualAddressHint: string;
  addressSection: string;
  photoSection: string;
  takePhoto: string;
  changePhoto: string;
  removePhoto: string;
  photoCompressed: string;
  duplicateWarningTitle: string;
  duplicateHighNote: string;
  duplicateNearbyNote: string;
  duplicatePhoneNote: string;
  duplicateNameNote: string;
  awayLabel: string;
  saveShop: string;
  savingShop: string;
  submitForApproval: string;
  cancel: string;
  approve: string;
  reject: string;
  rejectionReasonPlaceholder: string;
  confirmReject: string;
  navigate: string;
  pendingGeocode: string;
  syncPending: string;
  offlineBanner: string;
  onlineLabel: string;
  offlineLabel: string;
  language: string;
  signOut: string;
  installApp: string;
  installOnIOS: string;
  iosGuideTitle: string;
  iosGuideStep1: string;
  iosGuideStep2: string;
  close: string;
  teamTitle: string;
  teamSubtitle: string;
  active: string;
  inactive: string;
  makeAdmin: string;
  makeSalesman: string;
  activate: string;
  deactivate: string;
  approveUser: string;
  disableUser: string;
  pendingApprovalStatus: string;
  waitingApprovalTitle: string;
  waitingApprovalDesc: string;
  waitingApprovalRefresh: string;
  waitingApprovalSignedInAs: string;
  waitingApprovalStillPending: string;
  phasesTitle: string;
  phase1Label: string;
  phase2Label: string;
  phase3Label: string;
  phase4Label: string;
  phase5Label: string;
  phase1Status: string;
  upcomingStatus: string;
  addedBy: string;
  deleteShop: string;
  confirmDeleteShop: string;
  errShopName: string;
  errOwnerName: string;
  errPhone: string;
  errPin: string;
  errLocation: string;
  shopSavedApproved: string;
  shopSavedPending: string;
  shopSavedOffline: string;
  shopApprovedToast: string;
  shopRejectedToast: string;
  osmAttribution: string;
  viewDetails: string;
  backToShops: string;
  you: string;
  loginMapTitle: string;
  loginMapDesc: string;
  // Phase 2: Routes & Visits
  routes: string;
  todayRoute: string;
  manageRoutes: string;
  visitsAndFlags: string;
  newRoute: string;
  editRoute: string;
  deleteRoute: string;
  confirmDeleteRoute: string;
  routeName: string;
  routeNamePlaceholder: string;
  assignSalesman: string;
  selectSalesman: string;
  repeatLabel: string;
  repeatWeekly: string;
  repeatFortnightly: string;
  repeatMonthly: string;
  startDate: string;
  weekdaysLabel: string;
  weekdayShort: string[];
  approvedShopsOnly: string;
  pickShopsTitle: string;
  routeOrderTitle: string;
  optimiseRoute: string;
  routeOptimisedToast: string;
  moveUp: string;
  moveDown: string;
  removeStop: string;
  totalDistanceLabel: string;
  saveRoute: string;
  noRoutesTitle: string;
  noRoutesSubtitle: string;
  noApprovedShopsForRoute: string;
  errRouteName: string;
  errRouteSalesman: string;
  errRouteWeekdays: string;
  errRouteShops: string;
  errRouteDate: string;
  routeSavedToast: string;
  routeDeletedToast: string;
  noTodayRoutesTitle: string;
  noTodayRoutesSubtitle: string;
  progressOf: string;
  visitStatusPending: string;
  visitStatusOpen: string;
  visitStatusVisited: string;
  visitStatusNoSale: string;
  visitStatusSkipped: string;
  checkIn: string;
  checkOut: string;
  skipShop: string;
  noSaleOption: string;
  completedSaleOption: string;
  openVisitBanner: string;
  oneOpenVisitError: string;
  distanceFromShop: string;
  flagFarFromShop: string;
  flagPoorGps: string;
  flagReasonLabel: string;
  flagReasonPlaceholder: string;
  skipReasonLabel: string;
  skipReasonPlaceholder: string;
  noSaleReasonLabel: string;
  noSaleReasonPlaceholder: string;
  remarkLabel: string;
  remarkPlaceholder: string;
  confirmCheckIn: string;
  confirmCheckOut: string;
  confirmSkip: string;
  errReasonRequired: string;
  flaggedLabel: string;
  plannedLabel: string;
  visitedLabel: string;
  skippedLabel: string;
  checkInTime: string;
  checkOutTime: string;
  indiaTimeNote: string;
  filterAllRoutes: string;
  filterAllSalesmen: string;
  filterDateLabel: string;
  noVisitsForDate: string;
  shopLabel: string;
  routeMapLabel: string;
  pickOnMapHint: string;
  gpsCapturingVisit: string;
  gpsManualFallbackVisit: string;
  visitCheckedInToast: string;
  visitCheckedOutToast: string;
  visitSkippedToast: string;
  assignedViaRoute: string;
  routeStopsCount: string;
  showFlaggedOnly: string;
  notAssignedTitle: string;
  snapshotPreservedNote: string;
  // Phase 3: Shop remarks, change history, sale entries, Sheet tab
  shopRemarksLabel: string;
  shopRemarksPlaceholder: string;
  history: string;
  shopHistoryTitle: string;
  saleHistoryTitle: string;
  noChangesLogged: string;
  changedByLabel: string;
  oldValueLabel: string;
  newValueLabel: string;
  addSale: string;
  editSale: string;
  saleEntryTitle: string;
  productLabel: string;
  productPlaceholder: string;
  quantityLabel: string;
  saleAmountLabel: string;
  cashLabel: string;
  upiLabel: string;
  balanceLabel: string;
  extraRemarkLabel: string;
  extraRemarkPlaceholder: string;
  saveSale: string;
  saleSavedToast: string;
  errProductRequired: string;
  errNegativeOrInvalid: string;
  errOverpayment: string;
  sameDayEditNote: string;
  adminOnlyPastSale: string;
  sheet: string;
  downloadExcel: string;
  allDates: string;
  totalSale: string;
  totalCash: string;
  totalUpi: string;
  totalBalance: string;
  noSheetRows: string;
  colDate: string;
  colSalesman: string;
  colRoute: string;
  colShop: string;
  colArea: string;
  colCheckIn: string;
  colCheckOut: string;
  colStatus: string;
  colProduct: string;
  colQty: string;
  colSale: string;
  colCash: string;
  colUpi: string;
  colBalance: string;
  colRemarks: string;
  colFlag: string;
  colMapLink: string;
  openMap: string;
  totalsLabel: string;
  shopEditPostApprovalNote: string;
  rowsLabel: string;
  bengaluruOverview: string;
  coverageLayers: string;
  layerMappedRoads: string;
  layerApprovedShops: string;
  layerPendingShops: string;
  layerVisitedShops: string;
  layerAssignedRoutes: string;
  coverageDisclaimer: string;
  connectorStraightLineNote: string;
  mapSearchPlaceholder: string;
  mapSearchNoResults: string;
  mapSearchLocalHint: string;
  mapSearchPhotonHint: string;
  mapTileError: string;
  keepLastStopFixed: string;
  roadRoutingNotConfigured: string;
  roadRoutingError: string;
  roadDistanceLabel: string;
  straightLineOrderBtn: string;
  roadOptimiseBtn: string;
  roadOptimisedToast: string;
  roadRouteActiveLabel: string;
  routeLineLegendStraight: string;
  routeLineLegendRoad: string;
  clustersHint: string;
  // Phase 4: Offline sync reliability & Admin Daily Closeout
  syncStatusAllSynced: string;
  syncStatusLocalOnly: string;
  syncStatusPendingCount: string;
  syncStatusSyncingCount: string;
  syncStatusFailedCount: string;
  syncStatusAttentionCount: string;
  syncStatusLastSynced: string;
  syncRetryNow: string;
  syncDismiss: string;
  syncConflictNote: string;
  syncOpShop: string;
  syncOpVisit: string;
  syncOpSale: string;
  syncDetailsToggle: string;
  syncSignOutWarning: string;
  syncSavedLocallyOnly: string;
  sheetViewRegister: string;
  sheetViewCloseout: string;
  closeoutTitle: string;
  closeoutSubtitle: string;
  filterFromDate: string;
  filterToDate: string;
  filterAllStatuses: string;
  todayBtn: string;
  metricCompletedVisits: string;
  metricNoSaleVisits: string;
  metricSkippedVisits: string;
  metricAssignedStops: string;
  metricCompletionPct: string;
  salesBySalesmanTitle: string;
  salesByDayTitle: string;
  salesmanBreakdownHint: string;
  reconciliationTitle: string;
  reconOutstandingBalances: string;
  reconUnusualPayments: string;
  reconIncompleteVisits: string;
  reconFlaggedVisits: string;
  reconFailedSyncs: string;
  reconNone: string;
  exportJsonSnapshot: string;
  exportJsonDisclaimer: string;
  phaseStatusActive: string;
  phaseStatusReady: string;
  skippedSaleError: string;
  sheetLoadingAll: string;
  sheetLoadError: string;
  sheetTruncatedWarning: string;
  sheetReloadRecords: string;
  exportShopsCsv: string;
  shopsExportedToast: string;
  navigateGoogleMaps: string;
  locationUnavailableGps: string;
  navigateNextStop: string;
  lastAdminProtected: string;
  adminsSectionTitle: string;
  salesmenSectionTitle: string;
  pendingApprovalTab: string;
  activeTab: string;
  suspendedTab: string;
  rejectedTab: string;
  rejectUser: string;
  reactivateUser: string;
  suspendUser: string;
  searchTeamPlaceholder: string;
  assignedRoutesLabel: string;
  unassignedLabel: string;
  teamConfirmProceed: string;
  teamConfirmCancel: string;
  teamRejectionReasonPlaceholder: string;
  previousPage: string;
  nextPage: string;
  navTravelModeTitle: string;
  navModeDriving: string;
  navModeTwoWheeler: string;
  navModeWalking: string;
  accountRejectedTitle: string;
  accountRejectedDesc: string;
  accountSuspendedTitle: string;
  accountSuspendedDesc: string;
}

const en: Translations = {
  appName: 'Karavali Field',
  tagline: 'Every galli. Every rupee.',
  signInTitle: 'Sign in to run your Bengaluru field beat',
  signInSubtitle:
    'Built for distributors and field salesmen across all of Bengaluru.',
  signInGoogle: 'Sign in with Google',
  tryPreview: 'Explore with sample data',
  previewNote: 'Preview runs locally on this device. Sign in with Google to save to the cloud.',
  previewBanner: 'Local Preview',
  exitPreview: 'Sign in',
  switchRole: 'View as',
  adminRole: 'Admin',
  salesmanRole: 'Salesman',
  shops: 'Shops',
  map: 'Map',
  list: 'List',
  addShop: 'Add shop',
  editShop: 'Edit shop',
  team: 'Team',
  settings: 'Settings',
  approvals: 'Approvals',
  all: 'All',
  approved: 'Approved',
  pendingApproval: 'Pending',
  rejected: 'Rejected',
  searchPlaceholder: 'Search shop, owner, area, landmark, phone...',
  noShopsTitle: 'No shops found',
  noShopsSubtitle: 'Add your first Bengaluru shop using GPS location or clear your filters.',
  shopName: 'Shop name',
  shopNamePlaceholder: 'e.g. Sri Lakshmi Super Mart',
  ownerName: 'Owner name',
  ownerNamePlaceholder: 'e.g. Manjunath Gowda',
  phone: 'Mobile number',
  phonePlaceholder: '10-digit number',
  floorUnit: 'Floor / Shop number',
  floorUnitPlaceholder: 'e.g. Ground Floor, Shop 4',
  street: 'Street / Road',
  area: 'Area / Locality',
  areaPlaceholder: 'e.g. Locality or neighbourhood',
  landmark: 'Landmark',
  landmarkPlaceholder: 'e.g. Opposite Metro Pillar 112',
  town: 'Town / City',
  pinCode: 'PIN code',
  locationSection: 'Shop location',
  useCurrentLocation: 'Use current location',
  gettingGps: 'Locking GPS...',
  gpsWatching: 'Improving GPS lock',
  gpsBestLock: 'Best reading kept',
  useThisPinNow: 'Use this pin now',
  gpsSecondsLeft: 's left',
  retryGps: 'Retry GPS',
  gpsAccuracyLabel: 'Accuracy',
  gpsWeakWarning: 'Accuracy is over 20 m. Step into the open and tap Retry GPS for a sharper pin.',
  gpsGoodLabel: 'Sharp GPS lock',
  gpsDragHint: 'Zoom in to see road names, landmarks, and buildings. Drag the pin to the exact shop entrance.',
  gpsPermissionDenied: 'Location permission denied. Enable GPS in browser settings or drag the map pin manually.',
  gpsUnavailable: 'Could not read GPS signal. You can place the pin directly on the map.',
  outsideBengaluruWarning:
    'This pin is outside greater Bengaluru bounds. You can still save if this outlet is outside the city.',
  readFromMap: 'Read street & area',
  pleaseCheck: 'please check',
  tileGuessNote: 'Filled from nearby map labels — please check street and area.',
  tileGuessEmpty: 'No street or area labels loaded at this zoom yet. Zoom in or type them below.',
  manualAddressHint:
    'Street and area try to auto-fill from the loaded OpenFreeMap tiles. Type landmark, shop number, and PIN code.',
  addressSection: 'Address (editable)',
  photoSection: 'Shop front photo',
  takePhoto: 'Take shop photo',
  changePhoto: 'Retake photo',
  removePhoto: 'Remove',
  photoCompressed: 'Compressed to',
  duplicateWarningTitle: 'Possible duplicate shop nearby',
  duplicateHighNote: 'Very close or matching mobile number.',
  duplicateNearbyNote: 'Existing shop within 250 m.',
  duplicatePhoneNote: 'Same mobile number',
  duplicateNameNote: 'Similar shop name',
  awayLabel: 'away',
  saveShop: 'Save shop',
  savingShop: 'Saving...',
  submitForApproval: 'Save for admin approval',
  cancel: 'Cancel',
  approve: 'Approve',
  reject: 'Reject',
  rejectionReasonPlaceholder: 'Reason for rejection (optional)',
  confirmReject: 'Confirm reject',
  navigate: 'Navigate',
  pendingGeocode: 'Check address',
  syncPending: 'Sync pending',
  offlineBanner: 'Offline mode — new shops save on this phone and sync when online.',
  onlineLabel: 'Online',
  offlineLabel: 'Offline',
  language: 'Language',
  signOut: 'Sign out',
  installApp: 'Install app',
  installOnIOS: 'Install on iPhone',
  iosGuideTitle: 'Install Karavali Field on iPhone',
  iosGuideStep1: 'Tap the Share button in the Safari toolbar.',
  iosGuideStep2: 'Scroll down and tap Add to Home Screen.',
  close: 'Close',
  teamTitle: 'Team & roles',
  teamSubtitle: 'Admins share full organisation access and manage team permissions. Salesmen access their assigned routes and shops.',
  active: 'Active',
  inactive: 'Inactive',
  makeAdmin: 'Make admin',
  makeSalesman: 'Set salesman',
  activate: 'Activate',
  deactivate: 'Deactivate',
  approveUser: 'Approve',
  disableUser: 'Disable',
  pendingApprovalStatus: 'Waiting for approval',
  waitingApprovalTitle: 'Waiting for admin approval',
  waitingApprovalDesc:
    'Your account is registered, but an admin must approve your access before you can view or add shops.',
  waitingApprovalRefresh: 'Check approval status',
  waitingApprovalSignedInAs: 'Signed in as',
  waitingApprovalStillPending: 'Still waiting for admin approval.',
  phasesTitle: 'Build roadmap',
  phase1Label: '1. Login, roles, shops, location',
  phase2Label: '2. Routes and visits',
  phase3Label: '3. Sales, payments, receipts',
  phase4Label: '4. Stock, day close, offline',
  phase5Label: '5. Reports, targets, schemes',
  phase1Status: 'Active now',
  upcomingStatus: 'Next phase',
  addedBy: 'Added by',
  deleteShop: 'Delete',
  confirmDeleteShop: 'Remove this shop permanently?',
  errShopName: 'Enter a shop name (at least 2 letters).',
  errOwnerName: 'Enter the owner name.',
  errPhone: 'Enter a valid 10-digit mobile number.',
  errPin: 'PIN code must be 6 digits.',
  errLocation: 'Capture GPS or tap the map to set the shop location.',
  shopSavedApproved: 'Shop saved and added to directory.',
  shopSavedPending: 'Shop submitted. Waiting for admin approval.',
  shopSavedOffline: 'Saved offline on this device. Will sync automatically.',
  shopApprovedToast: 'Shop approved.',
  shopRejectedToast: 'Shop marked rejected.',
  osmAttribution: 'OpenFreeMap · OpenStreetMap',
  viewDetails: 'Details',
  backToShops: 'Back to shops',
  you: 'You',
  loginMapTitle: 'Open-source Bengaluru map',
  loginMapDesc: 'MapLibre + OpenFreeMap with 15-second GPS lock, 20 m alert, and no API fees.',
  routes: 'Routes',
  todayRoute: 'Today',
  manageRoutes: 'Manage routes',
  visitsAndFlags: 'Visits & flags',
  newRoute: 'New route',
  editRoute: 'Edit route',
  deleteRoute: 'Delete',
  confirmDeleteRoute: 'Delete this route? Past visits will stay unchanged.',
  routeName: 'Route name',
  routeNamePlaceholder: 'e.g. Monday - East Route',
  assignSalesman: 'Assigned salesman',
  selectSalesman: 'Select salesman',
  repeatLabel: 'Repeat',
  repeatWeekly: 'Weekly',
  repeatFortnightly: 'Fortnightly',
  repeatMonthly: 'Monthly',
  startDate: 'Start date (India time)',
  weekdaysLabel: 'Weekdays',
  weekdayShort: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  approvedShopsOnly: 'Only active shops can be added to a route.',
  pickShopsTitle: 'Pick shops',
  routeOrderTitle: 'Visit order',
  optimiseRoute: 'Optimise route',
  routeOptimisedToast: 'Route optimised by nearest straight-line distance.',
  moveUp: 'Move up',
  moveDown: 'Move down',
  removeStop: 'Remove',
  totalDistanceLabel: 'Straight-line distance',
  saveRoute: 'Save route',
  noRoutesTitle: 'No routes yet',
  noRoutesSubtitle: 'Create your first route using active shops and assign it to a salesman.',
  noApprovedShopsForRoute: 'Add at least one active shop before creating a route.',
  errRouteName: 'Enter a route name (at least 2 letters).',
  errRouteSalesman: 'Choose a salesman for this route.',
  errRouteWeekdays: 'Select at least one weekday.',
  errRouteShops: 'Pick at least one active shop.',
  errRouteDate: 'Choose a valid start date.',
  routeSavedToast: 'Route saved.',
  routeDeletedToast: 'Route deleted. Past visits were kept.',
  noTodayRoutesTitle: 'No route scheduled today',
  noTodayRoutesSubtitle: 'No route assigned to you runs today (India time).',
  progressOf: 'of',
  visitStatusPending: 'Pending',
  visitStatusOpen: 'Checked in',
  visitStatusVisited: 'Visited',
  visitStatusNoSale: 'No sale',
  visitStatusSkipped: 'Skipped',
  checkIn: 'Check in',
  checkOut: 'Check out',
  skipShop: 'Skip',
  noSaleOption: 'No sale',
  completedSaleOption: 'Visited',
  openVisitBanner: 'Open visit in progress',
  oneOpenVisitError: 'Check out from your current open visit first.',
  distanceFromShop: 'Distance from shop',
  flagFarFromShop: 'More than 100 m from the shop',
  flagPoorGps: 'GPS accuracy is over 20 m',
  flagReasonLabel: 'Reason (flagged for admin)',
  flagReasonPlaceholder: 'Explain why distance or GPS is off',
  skipReasonLabel: 'Skip reason',
  skipReasonPlaceholder: 'e.g. Shop closed, owner unavailable',
  noSaleReasonLabel: 'No sale reason',
  noSaleReasonPlaceholder: 'e.g. Stock already full, owner away',
  remarkLabel: 'Remark (optional)',
  remarkPlaceholder: 'Any note for admin',
  confirmCheckIn: 'Confirm check-in',
  confirmCheckOut: 'Confirm check-out',
  confirmSkip: 'Confirm skip',
  errReasonRequired: 'Please enter a short reason.',
  flaggedLabel: 'Flagged',
  plannedLabel: 'Planned',
  visitedLabel: 'Visited',
  skippedLabel: 'Skipped',
  checkInTime: 'Check-in',
  checkOutTime: 'Check-out',
  indiaTimeNote: 'India time (IST)',
  filterAllRoutes: 'All routes',
  filterAllSalesmen: 'All salesmen',
  filterDateLabel: 'Date (IST)',
  noVisitsForDate: 'No planned stops or visits for this date.',
  shopLabel: 'Shop',
  routeMapLabel: 'Route map',
  pickOnMapHint: 'Tap active shop pins to add or remove them from this route.',
  gpsCapturingVisit: 'Reading GPS...',
  gpsManualFallbackVisit: 'Could not read GPS — visit will be flagged for admin review.',
  visitCheckedInToast: 'Checked in.',
  visitCheckedOutToast: 'Checked out.',
  visitSkippedToast: 'Shop marked skipped.',
  assignedViaRoute: 'Route',
  routeStopsCount: 'stops',
  showFlaggedOnly: 'Flagged only',
  notAssignedTitle: 'Unassigned',
  snapshotPreservedNote: 'Past visits keep the original shop and route details even if you edit this route.',
  shopRemarksLabel: 'Shop remarks',
  shopRemarksPlaceholder: 'Timing, delivery notes, or shop preferences',
  history: 'History',
  shopHistoryTitle: 'Shop change history',
  saleHistoryTitle: 'Sale change history',
  noChangesLogged: 'No changes recorded yet.',
  changedByLabel: 'Changed by',
  oldValueLabel: 'Old',
  newValueLabel: 'New',
  addSale: 'Add sale',
  editSale: 'Edit sale',
  saleEntryTitle: 'Sale entry',
  productLabel: 'Product',
  productPlaceholder: 'e.g. Sunflower Oil 1L Box',
  quantityLabel: 'Quantity',
  saleAmountLabel: 'Sale amount (₹)',
  cashLabel: 'Cash (₹)',
  upiLabel: 'UPI (₹)',
  balanceLabel: 'Balance (₹)',
  extraRemarkLabel: 'Extra remark',
  extraRemarkPlaceholder: 'Follow-up note or payment date',
  saveSale: 'Save sale',
  saleSavedToast: 'Sale entry saved.',
  errProductRequired: 'Enter a product name.',
  errNegativeOrInvalid: 'Numbers must be 0 or higher.',
  errOverpayment: 'Cash + UPI cannot be more than Sale amount.',
  sameDayEditNote: 'Salesmen can edit this entry only today (IST).',
  adminOnlyPastSale: 'Past day entries can be edited by admin only.',
  sheet: 'Sheet',
  downloadExcel: 'Download Excel',
  allDates: 'All dates',
  totalSale: 'Total sale',
  totalCash: 'Total cash',
  totalUpi: 'Total UPI',
  totalBalance: 'Total balance',
  noSheetRows: 'No visits match the selected filters.',
  colDate: 'Date',
  colSalesman: 'Salesman',
  colRoute: 'Route',
  colShop: 'Shop',
  colArea: 'Area',
  colCheckIn: 'Check-in',
  colCheckOut: 'Check-out',
  colStatus: 'Status',
  colProduct: 'Product',
  colQty: 'Qty',
  colSale: 'Sale',
  colCash: 'Cash',
  colUpi: 'UPI',
  colBalance: 'Balance',
  colRemarks: 'Remarks',
  colFlag: 'Flag',
  colMapLink: 'Map',
  openMap: 'Open map',
  totalsLabel: 'Totals',
  shopEditPostApprovalNote: 'Every location, photo, detail or remark edit is logged for admin review. Status cannot be changed.',
  rowsLabel: 'rows',
  bengaluruOverview: 'Bengaluru overview',
  coverageLayers: 'Coverage layers',
  layerMappedRoads: 'Mapped roads (OpenStreetMap)',
  layerApprovedShops: 'Active shops',
  layerPendingShops: 'Inactive shops',
  layerVisitedShops: 'Visited shops',
  layerAssignedRoutes: 'Assigned route connectors',
  coverageDisclaimer:
    'Basemap roads reflect OpenStreetMap data, not shop coverage. Areas with no registered shops do not prove no customers exist.',
  connectorStraightLineNote: 'Dashed lines show stop order only (not road routes).',
  mapSearchPlaceholder: 'Search shop, street or place...',
  mapSearchNoResults: 'No matching shops or loaded map features found.',
  mapSearchLocalHint: 'Searching registered shops & loaded map tiles.',
  mapSearchPhotonHint: 'Searching shops, loaded tiles & Photon.',
  mapTileError: 'Map tiles could not load. Check your connection or retry.',
  keepLastStopFixed: 'Keep final stop fixed',
  roadRoutingNotConfigured:
    'Road-routing server (Valhalla / OSRM) is not configured. Straight-line order is available, but is NOT road-route optimisation.',
  roadRoutingError: 'Could not calculate road route from the configured server.',
  roadDistanceLabel: 'Road distance',
  straightLineOrderBtn: 'Order by straight-line',
  roadOptimiseBtn: 'Optimise by road',
  roadOptimisedToast: 'Route optimised using actual road-network distances.',
  roadRouteActiveLabel: 'Road route',
  routeLineLegendStraight: 'Straight-line stop order',
  routeLineLegendRoad: 'Road-network route',
  clustersHint: 'Zoom in to expand shop clusters',
  syncStatusAllSynced: 'All changes synced',
  syncStatusLocalOnly: 'Saved on device only — not yet synced to cloud',
  syncStatusPendingCount: 'waiting to sync',
  syncStatusSyncingCount: 'syncing...',
  syncStatusFailedCount: 'failed',
  syncStatusAttentionCount: 'needs attention',
  syncStatusLastSynced: 'Last synced',
  syncRetryNow: 'Retry now',
  syncDismiss: 'Remove',
  syncConflictNote: 'A newer version exists on the server. Review before retrying.',
  syncOpShop: 'Shop',
  syncOpVisit: 'Visit',
  syncOpSale: 'Sale',
  syncDetailsToggle: 'Details',
  syncSignOutWarning: 'You have unsynced changes on this device. They will stay saved for your account, but will not reach the server until you sign back in online. Sign out anyway?',
  syncSavedLocallyOnly: 'Saved on this phone (not yet in cloud).',
  sheetViewRegister: 'Sheet register',
  sheetViewCloseout: 'Daily closeout',
  closeoutTitle: 'Daily operations & closeout',
  closeoutSubtitle: 'Totals, salesman breakdown, and reconciliation from recorded visits and sales.',
  filterFromDate: 'From (IST)',
  filterToDate: 'To (IST)',
  filterAllStatuses: 'All statuses',
  todayBtn: 'Today',
  metricCompletedVisits: 'Completed visits',
  metricNoSaleVisits: 'No-sale visits',
  metricSkippedVisits: 'Skipped visits',
  metricAssignedStops: 'Scheduled stops',
  metricCompletionPct: 'Completion',
  salesBySalesmanTitle: 'Sales by salesman',
  salesByDayTitle: 'Sales by day (IST)',
  salesmanBreakdownHint: 'Click a salesman row to inspect their entries in the sheet register.',
  reconciliationTitle: 'Reconciliation checks',
  reconOutstandingBalances: 'Outstanding balances',
  reconUnusualPayments: 'Unusual payment entries',
  reconIncompleteVisits: 'Open / incomplete visits',
  reconFlaggedVisits: 'Flagged visits',
  reconFailedSyncs: 'Pending / failed offline syncs',
  reconNone: 'All clear — no items flagged.',
  exportJsonSnapshot: 'Export JSON snapshot',
  exportJsonDisclaimer: 'Exports currently loaded records only — NOT a full Firestore database backup (excludes photos, auth, and rules).',
  phaseStatusActive: 'Active',
  phaseStatusReady: 'Hardened',
  skippedSaleError: 'Cannot add a sale entry to a skipped visit.',
  sheetLoadingAll: 'Loading all matching records…',
  sheetLoadError: 'Could not load all records from Firestore. Totals are hidden until reload succeeds.',
  sheetTruncatedWarning: 'Safety limit reached while loading records. Narrow your date filter so totals are complete.',
  sheetReloadRecords: 'Reload records',
  exportShopsCsv: 'Export CSV',
  shopsExportedToast: 'Exported {count} shops to CSV.',
  navigateGoogleMaps: 'Navigate with Google Maps',
  locationUnavailableGps: "Location unavailable — add or update the shop's GPS position first.",
  navigateNextStop: 'Navigate to next stop',
  lastAdminProtected: 'Cannot demote or deactivate the last active Admin in this organisation.',
  adminsSectionTitle: 'Organisation Admins',
  salesmenSectionTitle: 'Field Salesmen',
  pendingApprovalTab: 'Pending Approval',
  activeTab: 'Active',
  suspendedTab: 'Suspended',
  rejectedTab: 'Rejected',
  rejectUser: 'Reject',
  reactivateUser: 'Reactivate',
  suspendUser: 'Suspend',
  searchTeamPlaceholder: 'Search name, email, or phone…',
  assignedRoutesLabel: 'Routes',
  unassignedLabel: 'Unassigned',
  teamConfirmProceed: 'Confirm change',
  teamConfirmCancel: 'Cancel',
  teamRejectionReasonPlaceholder: 'Optional note for rejection (e.g. not part of distributor team)',
  previousPage: 'Previous',
  nextPage: 'Next',
  navTravelModeTitle: 'Google Maps navigation mode',
  navModeDriving: 'Driving',
  navModeTwoWheeler: 'Two-wheeler',
  navModeWalking: 'Walking',
  accountRejectedTitle: 'Access request not approved',
  accountRejectedDesc:
    'An organisation Admin declined this Salesman access request. Contact your distributor Admin if this was unexpected.',
  accountSuspendedTitle: 'Account suspended',
  accountSuspendedDesc:
    'Your Karavali Field access is currently suspended by an organisation Admin. Ask an Admin to reactivate your account.',
};

const kn: Translations = {
  appName: 'ಕರಾವಳಿ ಫೀಲ್ಡ್',
  tagline: 'ಪ್ರತಿ ಗಲ್ಲಿ. ಪ್ರತಿ ರೂಪಾಯಿ.',
  signInTitle: 'ನಿಮ್ಮ ಬೆಂಗಳೂರು ಫೀಲ್ಡ್ ಬೀಟ್ ನಿರ್ವಹಿಸಲು ಲಾಗಿನ್ ಮಾಡಿ',
  signInSubtitle:
    'ಸಂಪೂರ್ಣ ಬೆಂಗಳೂರಿನ ವಿತರಕರು ಹಾಗೂ ಫೀಲ್ಡ್ ಸೇಲ್ಸ್‌ಮನ್‌ಗಳಿಗಾಗಿ.',
  signInGoogle: 'Google ಮೂಲಕ ಲಾಗಿನ್ ಮಾಡಿ',
  tryPreview: 'ಮಾದರಿ ಡೇಟಾದೊಂದಿಗೆ ನೋಡಿ',
  previewNote: 'ಪೂರ್ವವೀಕ್ಷಣೆ ಈ ಫೋನ್‌ನಲ್ಲಿ ಮಾತ್ರ ನಡೆಯುತ್ತದೆ. ಕ್ಲೌಡ್‌ನಲ್ಲಿ ಉಳಿಸಲು Google ಲಾಗಿನ್ ಮಾಡಿ.',
  previewBanner: 'ಸ್ಥಳೀಯ ಪೂರ್ವವೀಕ್ಷಣೆ',
  exitPreview: 'ಲಾಗಿನ್',
  switchRole: 'ಹೀಗೆ ನೋಡಿ',
  adminRole: 'ಅಡ್ಮಿನ್',
  salesmanRole: 'ಸೇಲ್ಸ್‌ಮನ್',
  shops: 'ಅಂಗಡಿಗಳು',
  map: 'ನಕ್ಷೆ',
  list: 'ಪಟ್ಟಿ',
  addShop: 'ಅಂಗಡಿ ಸೇರಿಸಿ',
  editShop: 'ಅಂಗಡಿ ತಿದ್ದುಪಡಿ',
  team: 'ತಂಡ',
  settings: 'ಸೆಟ್ಟಿಂಗ್ಸ್',
  approvals: 'ಅನುಮೋದನೆ',
  all: 'ಎಲ್ಲಾ',
  approved: 'ಅನುಮೋದಿತ',
  pendingApproval: 'ಬಾಕಿ ಇದೆ',
  rejected: 'ತಿರಸ್ಕರಿಸಿದ',
  searchPlaceholder: 'ಅಂಗಡಿ, ಮಾಲೀಕ, ಪ್ರದೇಶ, ಲ್ಯಾಂಡ್‌ಮಾರ್ಕ್, ಫೋನ್ ಹುಡುಕಿ...',
  noShopsTitle: 'ಯಾವುದೇ ಅಂಗಡಿಗಳು ಕಂಡುಬಂದಿಲ್ಲ',
  noShopsSubtitle: 'GPS ಸ್ಥಳದೊಂದಿಗೆ ನಿಮ್ಮ ಮೊದಲ ಬೆಂಗಳೂರು ಅಂಗಡಿಯನ್ನು ಸೇರಿಸಿ.',
  shopName: 'ಅಂಗಡಿಯ ಹೆಸರು',
  shopNamePlaceholder: 'ಉದಾ: ಶ್ರೀ ಲಕ್ಷ್ಮೀ ಸೂಪರ್ ಮಾರ್ಟ್',
  ownerName: 'ಮಾಲೀಕರ ಹೆಸರು',
  ownerNamePlaceholder: 'ಉದಾ: ಮಂಜುನಾಥ್ ಗೌಡ',
  phone: 'ಮೊಬೈಲ್ ಸಂಖ್ಯೆ',
  phonePlaceholder: '10 ಅಂಕಿಯ ಸಂಖ್ಯೆ',
  floorUnit: 'ಮಹಡಿ / ಅಂಗಡಿ ಸಂಖ್ಯೆ',
  floorUnitPlaceholder: 'ಉದಾ: ನೆಲ ಮಹಡಿ, ಅಂಗಡಿ 4',
  street: 'ರಸ್ತೆ / ಬೀದಿ',
  area: 'ಪ್ರದೇಶ / ಬಡಾವಣೆ',
  areaPlaceholder: 'ಉದಾ: ಪ್ರದೇಶ ಅಥವಾ ಬಡಾವಣೆ',
  landmark: 'ಲ್ಯಾಂಡ್‌ಮಾರ್ಕ್ / ಗುರುತು',
  landmarkPlaceholder: 'ಉದಾ: ಮೆಟ್ರೋ ಪಿಲ್ಲರ್ 112 ಎದುರು',
  town: 'ಊರು / ನಗರ',
  pinCode: 'ಪಿನ್ ಕೋಡ್',
  locationSection: 'ಅಂಗಡಿ ಸ್ಥಳ',
  useCurrentLocation: 'ಪ್ರಸ್ತುತ ಸ್ಥಳ ಬಳಸಿ',
  gettingGps: 'GPS ಲಾಕ್ ಆಗುತ್ತಿದೆ...',
  gpsWatching: 'GPS ನಿಖರತೆ ಸುಧಾರಿಸುತ್ತಿದೆ',
  gpsBestLock: 'ಅತ್ಯುತ್ತಮ ರೀಡಿಂಗ್ ಇರಿಸಲಾಗಿದೆ',
  useThisPinNow: 'ಈ ಪಿನ್ ಈಗಲೇ ಬಳಸಿ',
  gpsSecondsLeft: 'ಸೆಕೆಂಡ್ ಬಾಕಿ',
  retryGps: 'ಮತ್ತೆ GPS ಪ್ರಯತ್ನಿಸಿ',
  gpsAccuracyLabel: 'ನಿಖರತೆ',
  gpsWeakWarning: 'ನಿಖರತೆ 20 ಮೀ ಗಿಂತ ಹೆಚ್ಚಿದೆ. ತೆರೆದ ಜಾಗಕ್ಕೆ ಹೋಗಿ ಮತ್ತೆ GPS ಪ್ರಯತ್ನಿಸಿ.',
  gpsGoodLabel: 'ನಿಖರ GPS ಸಿಕ್ಕಿದೆ',
  gpsDragHint: 'ರಸ್ತೆ ಹೆಸರು, ಲ್ಯಾಂಡ್‌ಮಾರ್ಕ್ ಮತ್ತು ಕಟ್ಟಡಗಳನ್ನು ನೋಡಲು ಜೂಮ್ ಮಾಡಿ. ಪಿನ್ ಅನ್ನು ನಿಖರ ಪ್ರವೇಶಕ್ಕೆ ಎಳೆಯಿರಿ.',
  gpsPermissionDenied: 'ಸ್ಥಳ ಅನುಮತಿ ನೀಡಿಲ್ಲ. ಬ್ರೌಸರ್ ಸೆಟ್ಟಿಂಗ್ಸ್‌ನಲ್ಲಿ GPS ಆನ್ ಮಾಡಿ.',
  gpsUnavailable: 'GPS ಸಿಗ್ನಲ್ ಸಿಗಲಿಲ್ಲ. ನಕ್ಷೆಯಲ್ಲಿ ಪಿನ್ ಅನ್ನು ನೀವೇ ಇರಿಸಬಹುದು.',
  outsideBengaluruWarning:
    'ಈ ಪಿನ್ ಗ್ರೇಟರ್ ಬೆಂಗಳೂರು ಗಡಿಯ ಹೊರಗಿದೆ. ಅಗತ್ಯವಿದ್ದರೆ ನೀವು ಈಗಲೂ ಉಳಿಸಬಹುದು.',
  readFromMap: 'ರಸ್ತೆ ಮತ್ತು ಪ್ರದೇಶ ಓದಿ',
  pleaseCheck: 'ದಯವಿಟ್ಟು ಪರಿಶೀಲಿಸಿ',
  tileGuessNote: 'ನಕ್ಷೆಯ ಹತ್ತಿರದ ಹೆಸರುಗಳಿಂದ ತುಂಬಲಾಗಿದೆ — ರಸ್ತೆ ಮತ್ತು ಪ್ರದೇಶವನ್ನು ಪರಿಶೀಲಿಸಿ.',
  tileGuessEmpty: 'ಈ ಜೂಮ್‌ನಲ್ಲಿ ರಸ್ತೆ ಅಥವಾ ಪ್ರದೇಶದ ಹೆಸರು ಸಿಗಲಿಲ್ಲ. ಜೂಮ್ ಮಾಡಿ ಅಥವಾ ನೀವೇ ಬರೆಯಿರಿ.',
  manualAddressHint:
    'OpenFreeMap ನಿಂದ ರಸ್ತೆ ಮತ್ತು ಪ್ರದೇಶ ತುಂಬಲು ಪ್ರಯತ್ನಿಸಲಾಗುತ್ತದೆ. ಲ್ಯಾಂಡ್‌ಮಾರ್ಕ್, ಅಂಗಡಿ ಸಂಖ್ಯೆ ಮತ್ತು ಪಿನ್ ಕೋಡ್ ನೀವೇ ಬರೆಯಿರಿ.',
  addressSection: 'ವಿಳಾಸ (ತಿದ್ದುಪಡಿ ಮಾಡಬಹುದು)',
  photoSection: 'ಅಂಗಡಿಯ ಫೋಟೋ',
  takePhoto: 'ಅಂಗಡಿ ಫೋಟೋ ತೆಗೆಯಿರಿ',
  changePhoto: 'ಮತ್ತೆ ಫೋಟೋ ತೆಗೆಯಿರಿ',
  removePhoto: 'ತೆಗೆದುಹಾಕಿ',
  photoCompressed: 'ಕುಗ್ಗಿಸಿದ ಗಾತ್ರ',
  duplicateWarningTitle: 'ಹತ್ತಿರದಲ್ಲಿ ಅದೇ ರೀತಿಯ ಅಂಗಡಿ ಇದೆ',
  duplicateHighNote: 'ತುಂಬಾ ಹತ್ತಿರದಲ್ಲಿದೆ ಅಥವಾ ಅದೇ ಫೋನ್ ಸಂಖ್ಯೆ.',
  duplicateNearbyNote: '250 ಮೀ ಒಳಗೆ ಈಗಾಗಲೇ ಅಂಗಡಿ ಇದೆ.',
  duplicatePhoneNote: 'ಅದೇ ಮೊಬೈಲ್ ಸಂಖ್ಯೆ',
  duplicateNameNote: 'ಹೋಲುವ ಅಂಗಡಿ ಹೆಸರು',
  awayLabel: 'ದೂರದಲ್ಲಿ',
  saveShop: 'ಅಂಗಡಿ ಉಳಿಸಿ',
  savingShop: 'ಉಳಿಸಲಾಗುತ್ತಿದೆ...',
  submitForApproval: 'ಅನುಮೋದನೆಗೆ ಕಳುಹಿಸಿ',
  cancel: 'ರದ್ದುಮಾಡಿ',
  approve: 'ಅನುಮೋದಿಸಿ',
  reject: 'ತಿರಸ್ಕರಿಸಿ',
  rejectionReasonPlaceholder: 'ತಿರಸ್ಕಾರದ ಕಾರಣ (ಐಚ್ಛಿಕ)',
  confirmReject: 'ತಿರಸ್ಕರಿಸಲು ಖಚಿತಪಡಿಸಿ',
  navigate: 'ದಾರಿ ತೋರಿಸಿ',
  pendingGeocode: 'ವಿಳಾಸ ಪರಿಶೀಲಿಸಿ',
  syncPending: 'ಸಿಂಕ್ ಬಾಕಿ',
  offlineBanner: 'ಆಫ್‌ಲೈನ್ ಮೋಡ್ — ಹೊಸ ಅಂಗಡಿಗಳು ಫೋನ್‌ನಲ್ಲಿ ಉಳಿಯುತ್ತವೆ, ನಂತರ ಸಿಂಕ್ ಆಗುತ್ತವೆ.',
  onlineLabel: 'ಆನ್‌ಲೈನ್',
  offlineLabel: 'ಆಫ್‌ಲೈನ್',
  language: 'ಭಾಷೆ',
  signOut: 'ಲಾಗ್‌ಔಟ್',
  installApp: 'ಆ್ಯಪ್ ಇನ್‌ಸ್ಟಾಲ್',
  installOnIOS: 'iPhone ನಲ್ಲಿ ಇನ್‌ಸ್ಟಾಲ್',
  iosGuideTitle: 'iPhone ನಲ್ಲಿ ಕರಾವಳಿ ಫೀಲ್ಡ್ ಇನ್‌ಸ್ಟಾಲ್',
  iosGuideStep1: 'Safari ಕೆಳಗಿನ Share ಬಟನ್ ಒತ್ತಿ.',
  iosGuideStep2: 'Add to Home Screen ಆಯ್ಕೆಮಾಡಿ.',
  close: 'ಮುಚ್ಚಿ',
  teamTitle: 'ತಂಡ ಮತ್ತು ಪಾತ್ರಗಳು',
  teamSubtitle: 'ಅಡ್ಮಿನ್ ಎಲ್ಲಾ ಅಂಗಡಿಗಳನ್ನು ಅನುಮೋದಿಸಬಹುದು. ಸೇಲ್ಸ್‌ಮನ್ ತಮ್ಮ ಅಂಗಡಿಗಳನ್ನು ಮಾತ್ರ ನೋಡುತ್ತಾರೆ.',
  active: 'ಸಕ್ರಿಯ',
  inactive: 'ನಿಷ್ಕ್ರಿಯ',
  makeAdmin: 'ಅಡ್ಮಿನ್ ಮಾಡಿ',
  makeSalesman: 'ಸೇಲ್ಸ್‌ಮನ್ ಮಾಡಿ',
  activate: 'ಸಕ್ರಿಯಗೊಳಿಸಿ',
  deactivate: 'ನಿಷ್ಕ್ರಿಯಗೊಳಿಸಿ',
  approveUser: 'ಅನುಮೋದಿಸಿ',
  disableUser: 'ನಿಷ್ಕ್ರಿಯಗೊಳಿಸಿ',
  pendingApprovalStatus: 'ಅನುಮೋದನೆಗಾಗಿ ಕಾಯುತ್ತಿದೆ',
  waitingApprovalTitle: 'ಅಡ್ಮಿನ್ ಅನುಮೋದನೆಗಾಗಿ ಕಾಯುತ್ತಿದೆ',
  waitingApprovalDesc:
    'ನಿಮ್ಮ ಖಾತೆ ನೋಂದಾಯಿತವಾಗಿದೆ, ಆದರೆ ಅಂಗಡಿಗಳನ್ನು ನೋಡಲು ಅಥವಾ ಸೇರಿಸಲು ಅಡ್ಮಿನ್ ಅನುಮೋದನೆ ಅಗತ್ಯವಿದೆ.',
  waitingApprovalRefresh: 'ಅನುಮೋದನೆ ಸ್ಥಿತಿ ಪರಿಶೀಲಿಸಿ',
  waitingApprovalSignedInAs: 'ಲಾಗಿನ್ ಆಗಿರುವ ಇಮೇಲ್',
  waitingApprovalStillPending: 'ಇನ್ನೂ ಅಡ್ಮಿನ್ ಅನುಮೋದನೆಗಾಗಿ ಕಾಯುತ್ತಿದೆ.',
  phasesTitle: 'ಹಂತಗಳ ಯೋಜನೆ',
  phase1Label: '1. ಲಾಗಿನ್, ಪಾತ್ರಗಳು, ಅಂಗಡಿಗಳು, ಸ್ಥಳ',
  phase2Label: '2. ಮಾರ್ಗಗಳು ಮತ್ತು ಭೇಟಿಗಳು',
  phase3Label: '3. ಮಾರಾಟ, ಪಾವತಿ, ರಸೀದಿ',
  phase4Label: '4. ಸ್ಟಾಕ್, ದಿನ ಮುಕ್ತಾಯ, ಆಫ್‌ಲೈನ್',
  phase5Label: '5. ವರದಿಗಳು, ಗುರಿ, ಯೋಜನೆಗಳು',
  phase1Status: 'ಈಗ ಸಕ್ರಿಯ',
  upcomingStatus: 'ಮುಂದಿನ ಹಂತ',
  addedBy: 'ಸೇರಿಸಿದವರು',
  deleteShop: 'ಅಳಿಸಿ',
  confirmDeleteShop: 'ಈ ಅಂಗಡಿಯನ್ನು ಶಾಶ್ವತವಾಗಿ ಅಳಿಸಬೇಕೆ?',
  errShopName: 'ಅಂಗಡಿಯ ಹೆಸರನ್ನು ನಮೂದಿಸಿ (ಕನಿಷ್ಠ 2 ಅಕ್ಷರ).',
  errOwnerName: 'ಮಾಲೀಕರ ಹೆಸರನ್ನು ನಮೂದಿಸಿ.',
  errPhone: 'ಸರಿಯಾದ 10 ಅಂಕಿಯ ಮೊಬೈಲ್ ಸಂಖ್ಯೆ ನೀಡಿ.',
  errPin: 'ಪಿನ್ ಕೋಡ್ 6 ಅಂಕಿಗಳಾಗಿರಬೇಕು.',
  errLocation: 'GPS ಪಡೆಯಿರಿ ಅಥವಾ ನಕ್ಷೆಯಲ್ಲಿ ಸ್ಥಳ ಆಯ್ಕೆಮಾಡಿ.',
  shopSavedApproved: 'ಅಂಗಡಿ ಉಳಿಸಿ ಪಟ್ಟಿಗೆ ಸೇರಿಸಲಾಗಿದೆ.',
  shopSavedPending: 'ಅಂಗಡಿ ಕಳುಹಿಸಲಾಗಿದೆ. ಅಡ್ಮಿನ್ ಅನುಮೋದನೆಗಾಗಿ ಕಾಯುತ್ತಿದೆ.',
  shopSavedOffline: 'ಈ ಫೋನ್‌ನಲ್ಲಿ ಆಫ್‌ಲೈನ್ ಉಳಿಸಲಾಗಿದೆ. ನಂತರ ಸಿಂಕ್ ಆಗುತ್ತದೆ.',
  shopApprovedToast: 'ಅಂಗಡಿ ಅನುಮೋದಿಸಲಾಗಿದೆ.',
  shopRejectedToast: 'ಅಂಗಡಿ ತಿರಸ್ಕರಿಸಲಾಗಿದೆ.',
  osmAttribution: 'OpenFreeMap · OpenStreetMap',
  viewDetails: 'ವಿವರಗಳು',
  backToShops: 'ಅಂಗಡಿಗಳಿಗೆ ಹಿಂತಿರುಗಿ',
  you: 'ನೀವು',
  loginMapTitle: 'ಮುಕ್ತ-ಮೂಲ ಬೆಂಗಳೂರು ನಕ್ಷೆ',
  loginMapDesc: 'MapLibre + OpenFreeMap, 15 ಸೆಕೆಂಡ್ GPS ಲಾಕ್, 20 ಮೀ ಎಚ್ಚರಿಕೆ — ಶೂನ್ಯ API ಶುಲ್ಕ.',
  routes: 'ಮಾರ್ಗಗಳು',
  todayRoute: 'ಇಂದಿನ ಮಾರ್ಗ',
  manageRoutes: 'ಮಾರ್ಗ ನಿರ್ವಹಣೆ',
  visitsAndFlags: 'ಭೇಟಿ & ಫ್ಲ್ಯಾಗ್',
  newRoute: 'ಹೊಸ ಮಾರ್ಗ',
  editRoute: 'ಮಾರ್ಗ ತಿದ್ದುಪಡಿ',
  deleteRoute: 'ಅಳಿಸಿ',
  confirmDeleteRoute: 'ಈ ಮಾರ್ಗವನ್ನು ಅಳಿಸಬೇಕೆ? ಹಳೆಯ ಭೇಟಿಗಳು ಬದಲಾಗುವುದಿಲ್ಲ.',
  routeName: 'ಮಾರ್ಗದ ಹೆಸರು',
  routeNamePlaceholder: 'ಉದಾ: ಸೋಮವಾರ - ಪೂರ್ವ ಮಾರ್ಗ',
  assignSalesman: 'ನೇಮಿಸಿದ ಸೇಲ್ಸ್‌ಮನ್',
  selectSalesman: 'ಸೇಲ್ಸ್‌ಮನ್ ಆಯ್ಕೆಮಾಡಿ',
  repeatLabel: 'ಪುನರಾವರ್ತನೆ',
  repeatWeekly: 'ವಾರಕ್ಕೊಮ್ಮೆ',
  repeatFortnightly: 'ಹದಿನೈದು ದಿನಕ್ಕೊಮ್ಮೆ',
  repeatMonthly: 'ತಿಂಗಳಿಗೊಮ್ಮೆ',
  startDate: 'ಪ್ರಾರಂಭ ದಿನಾಂಕ (ಭಾರತ ಸಮಯ)',
  weekdaysLabel: 'ವಾರದ ದಿನಗಳು',
  weekdayShort: ['ಭಾನು', 'ಸೋಮ', 'ಮಂಗಳ', 'ಬುಧ', 'ಗುರು', 'ಶುಕ್ರ', 'ಶನಿ'],
  approvedShopsOnly: 'ಅನುಮೋದಿತ ಅಂಗಡಿಗಳನ್ನು ಮಾತ್ರ ಮಾರ್ಗಕ್ಕೆ ಸೇರಿಸಬಹುದು.',
  pickShopsTitle: 'ಅಂಗಡಿ ಆಯ್ಕೆ',
  routeOrderTitle: 'ಭೇಟಿ ಕ್ರಮ',
  optimiseRoute: 'ಮಾರ್ಗ ಉತ್ತಮಗೊಳಿಸಿ',
  routeOptimisedToast: 'ಹತ್ತಿರದ ದೂರದ ಆಧಾರದಲ್ಲಿ ಮಾರ್ಗ ಜೋಡಿಸಲಾಗಿದೆ.',
  moveUp: 'ಮೇಲೆ',
  moveDown: 'ಕೆಳಗೆ',
  removeStop: 'ತೆಗೆದುಹಾಕಿ',
  totalDistanceLabel: 'ನೇರ ದೂರ',
  saveRoute: 'ಮಾರ್ಗ ಉಳಿಸಿ',
  noRoutesTitle: 'ಇನ್ನೂ ಮಾರ್ಗಗಳಿಲ್ಲ',
  noRoutesSubtitle: 'ಅನುಮೋದಿತ ಅಂಗಡಿಗಳೊಂದಿಗೆ ಮೊದಲ ಮಾರ್ಗ ರಚಿಸಿ ಸೇಲ್ಸ್‌ಮನ್‌ಗೆ ನೇಮಿಸಿ.',
  noApprovedShopsForRoute: 'ಮಾರ್ಗ ರಚಿಸುವ ಮೊದಲು ಕನಿಷ್ಠ ಒಂದು ಅಂಗಡಿಯನ್ನು ಅನುಮೋದಿಸಿ.',
  errRouteName: 'ಮಾರ್ಗದ ಹೆಸರನ್ನು ನಮೂದಿಸಿ (ಕನಿಷ್ಠ 2 ಅಕ್ಷರ).',
  errRouteSalesman: 'ಸೇಲ್ಸ್‌ಮನ್ ಆಯ್ಕೆಮಾಡಿ.',
  errRouteWeekdays: 'ಕನಿಷ್ಠ ಒಂದು ವಾರದ ದಿನ ಆಯ್ಕೆಮಾಡಿ.',
  errRouteShops: 'ಕನಿಷ್ಠ ಒಂದು ಅನುಮೋದಿತ ಅಂಗಡಿ ಆಯ್ಕೆಮಾಡಿ.',
  errRouteDate: 'ಸರಿಯಾದ ಪ್ರಾರಂಭ ದಿನಾಂಕ ಆಯ್ಕೆಮಾಡಿ.',
  routeSavedToast: 'ಮಾರ್ಗ ಉಳಿಸಲಾಗಿದೆ.',
  routeDeletedToast: 'ಮಾರ್ಗ ಅಳಿಸಲಾಗಿದೆ. ಹಳೆಯ ಭೇಟಿಗಳು ಸುರಕ್ಷಿತವಾಗಿವೆ.',
  noTodayRoutesTitle: 'ಇಂದು ಯಾವುದೇ ಮಾರ್ಗವಿಲ್ಲ',
  noTodayRoutesSubtitle: 'ಇಂದಿಗೆ (ಭಾರತ ಸಮಯ) ನಿಮಗೆ ನೇಮಿಸಿದ ಮಾರ್ಗವಿಲ್ಲ.',
  progressOf: 'ರಲ್ಲಿ',
  visitStatusPending: 'ಬಾಕಿ',
  visitStatusOpen: 'ಚೆಕ್-ಇನ್ ಆಗಿದೆ',
  visitStatusVisited: 'ಭೇಟಿ ಮಾಡಲಾಗಿದೆ',
  visitStatusNoSale: 'ಮಾರಾಟ ಇಲ್ಲ',
  visitStatusSkipped: 'ಬಿಟ್ಟುಹೋಗಿದೆ',
  checkIn: 'ಚೆಕ್ ಇನ್',
  checkOut: 'ಚೆಕ್ ಔಟ್',
  skipShop: 'ಬಿಟ್ಟುಬಿಡಿ',
  noSaleOption: 'ಮಾರಾಟ ಇಲ್ಲ',
  completedSaleOption: 'ಭೇಟಿ ಮಾಡಲಾಗಿದೆ',
  openVisitBanner: 'ತೆರೆದ ಭೇಟಿ ನಡೆಯುತ್ತಿದೆ',
  oneOpenVisitError: 'ಮೊದಲು ಈಗಿನ ಭೇಟಿಯಿಂದ ಚೆಕ್ ಔಟ್ ಮಾಡಿ.',
  distanceFromShop: 'ಅಂಗಡಿಯಿಂದ ದೂರ',
  flagFarFromShop: 'ಅಂಗಡಿಯಿಂದ 100 ಮೀ ಗಿಂತ ದೂರದಲ್ಲಿದೆ',
  flagPoorGps: 'GPS ನಿಖರತೆ 20 ಮೀ ಗಿಂತ ಹೆಚ್ಚಿದೆ',
  flagReasonLabel: 'ಕಾರಣ (ಅಡ್ಮಿನ್ ಫ್ಲ್ಯಾಗ್)',
  flagReasonPlaceholder: 'ದೂರ ಅಥವಾ GPS ಸಮಸ್ಯೆಯ ಕಾರಣ ಬರೆಯಿರಿ',
  skipReasonLabel: 'ಬಿಟ್ಟುಬಿಡುವ ಕಾರಣ',
  skipReasonPlaceholder: 'ಉದಾ: ಅಂಗಡಿ ಮುಚ್ಚಿತ್ತು',
  noSaleReasonLabel: 'ಮಾರಾಟ ಇಲ್ಲದ ಕಾರಣ',
  noSaleReasonPlaceholder: 'ಉದಾ: ಸ್ಟಾಕ್ ಇದೆ, ಮಾಲೀಕರಿಲ್ಲ',
  remarkLabel: 'ಟಿಪ್ಪಣಿ (ಐಚ್ಛಿಕ)',
  remarkPlaceholder: 'ಅಡ್ಮಿನ್‌ಗೆ ಯಾವುದೇ ಸೂಚನೆ',
  confirmCheckIn: 'ಚೆಕ್ ಇನ್ ದೃಢೀಕರಿಸಿ',
  confirmCheckOut: 'ಚೆಕ್ ಔಟ್ ದೃಢೀಕರಿಸಿ',
  confirmSkip: 'ಬಿಟ್ಟುಬಿಡಲು ದೃಢೀಕರಿಸಿ',
  errReasonRequired: 'ದಯವಿಟ್ಟು ಕಾರಣ ಬರೆಯಿರಿ.',
  flaggedLabel: 'ಫ್ಲ್ಯಾಗ್ ಆಗಿದೆ',
  plannedLabel: 'ಯೋಜಿತ',
  visitedLabel: 'ಭೇಟಿ',
  skippedLabel: 'ಬಿಟ್ಟವು',
  checkInTime: 'ಚೆಕ್-ಇನ್',
  checkOutTime: 'ಚೆಕ್-ಔಟ್',
  indiaTimeNote: 'ಭಾರತ ಸಮಯ (IST)',
  filterAllRoutes: 'ಎಲ್ಲಾ ಮಾರ್ಗಗಳು',
  filterAllSalesmen: 'ಎಲ್ಲಾ ಸೇಲ್ಸ್‌ಮನ್',
  filterDateLabel: 'ದಿನಾಂಕ (IST)',
  noVisitsForDate: 'ಈ ದಿನಾಂಕಕ್ಕೆ ಯೋಜಿತ ಭೇಟಿಗಳಿಲ್ಲ.',
  shopLabel: 'ಅಂಗಡಿ',
  routeMapLabel: 'ಮಾರ್ಗ ನಕ್ಷೆ',
  pickOnMapHint: 'ಮಾರ್ಗಕ್ಕೆ ಸೇರಿಸಲು ಅಥವಾ ತೆಗೆಯಲು ಅನುಮೋದಿತ ಪಿನ್ ಒತ್ತಿ.',
  gpsCapturingVisit: 'GPS ಪಡೆಯಲಾಗುತ್ತಿದೆ...',
  gpsManualFallbackVisit: 'GPS ಸಿಗಲಿಲ್ಲ — ಅಡ್ಮಿನ್ ಪರಿಶೀಲನೆಗೆ ಫ್ಲ್ಯಾಗ್ ಮಾಡಲಾಗುತ್ತದೆ.',
  visitCheckedInToast: 'ಚೆಕ್ ಇನ್ ಆಗಿದೆ.',
  visitCheckedOutToast: 'ಚೆಕ್ ಔಟ್ ಆಗಿದೆ.',
  visitSkippedToast: 'ಬಿಟ್ಟುಹೋಗಿದೆ ಎಂದು ಗುರುತಿಸಲಾಗಿದೆ.',
  assignedViaRoute: 'ಮಾರ್ಗ',
  routeStopsCount: 'ಅಂಗಡಿಗಳು',
  showFlaggedOnly: 'ಫ್ಲ್ಯಾಗ್ ಮಾತ್ರ',
  notAssignedTitle: 'ನೇಮಿಸಲಾಗಿಲ್ಲ',
  snapshotPreservedNote: 'ಮಾರ್ಗ ಬದಲಾಯಿಸಿದರೂ ಹಳೆಯ ಭೇಟಿಗಳು ಬದಲಾಗುವುದಿಲ್ಲ.',
  shopRemarksLabel: 'ಅಂಗಡಿ ಟಿಪ್ಪಣಿ',
  shopRemarksPlaceholder: 'ಸಮಯ, ಡೆಲಿವರಿ ಅಥವಾ ಅಂಗಡಿ ಸೂಚನೆಗಳು',
  history: 'ಇತಿಹಾಸ',
  shopHistoryTitle: 'ಅಂಗಡಿ ಬದಲಾವಣೆ ಇತಿಹಾಸ',
  saleHistoryTitle: 'ಮಾರಾಟ ಬದಲಾವಣೆ ಇತಿಹಾಸ',
  noChangesLogged: 'ಇನ್ನೂ ಯಾವುದೇ ಬದಲಾವಣೆ ದಾಖಲಾಗಿಲ್ಲ.',
  changedByLabel: 'ಬದಲಿಸಿದವರು',
  oldValueLabel: 'ಹಳೆಯದು',
  newValueLabel: 'ಹೊಸದು',
  addSale: 'ಮಾರಾಟ ಸೇರಿಸಿ',
  editSale: 'ಮಾರಾಟ ತಿದ್ದು',
  saleEntryTitle: 'ಮಾರಾಟ ನಮೂದು',
  productLabel: 'ಉತ್ಪನ್ನ',
  productPlaceholder: 'ಉದಾ: ಸನ್‌ಫ್ಲವರ್ ಆಯಿಲ್ 1L ಬಾಕ್ಸ್',
  quantityLabel: 'ಪ್ರಮಾಣ',
  saleAmountLabel: 'ಮಾರಾಟ ಮೊತ್ತ (₹)',
  cashLabel: 'ನಗದು (₹)',
  upiLabel: 'UPI (₹)',
  balanceLabel: 'ಬಾಕಿ (₹)',
  extraRemarkLabel: 'ಹೆಚ್ಚುವರಿ ಟಿಪ್ಪಣಿ',
  extraRemarkPlaceholder: 'ಫಾಲೋ-ಅಪ್ ಅಥವಾ ಪಾವತಿ ದಿನಾಂಕ',
  saveSale: 'ಮಾರಾಟ ಉಳಿಸಿ',
  saleSavedToast: 'ಮಾರಾಟ ನಮೂದು ಉಳಿಸಲಾಗಿದೆ.',
  errProductRequired: 'ಉತ್ಪನ್ನದ ಹೆಸರು ಬರೆಯಿರಿ.',
  errNegativeOrInvalid: 'ಸಂಖ್ಯೆಗಳು 0 ಅಥವಾ ಹೆಚ್ಚಿರಬೇಕು.',
  errOverpayment: 'ನಗದು + UPI ಮೊತ್ತವು ಮಾರಾಟ ಮೊತ್ತಕ್ಕಿಂತ ಹೆಚ್ಚಾಗಬಾರದು.',
  sameDayEditNote: 'ಸೇಲ್ಸ್‌ಮ್ಯಾನ್ ಈ ದಿನದ (IST) ನಮೂದನ್ನು ಮಾತ್ರ ತಿದ್ದಬಹುದು.',
  adminOnlyPastSale: 'ಹಳೆಯ ದಿನದ ನಮೂದುಗಳನ್ನು ಅಡ್ಮಿನ್ ಮಾತ್ರ ತಿದ್ದಬಹುದು.',
  sheet: 'ಶೀಟ್',
  downloadExcel: 'Excel ಡೌನ್‌ಲೋಡ್',
  allDates: 'ಎಲ್ಲಾ ದಿನಾಂಕಗಳು',
  totalSale: 'ಒಟ್ಟು ಮಾರಾಟ',
  totalCash: 'ಒಟ್ಟು ನಗದು',
  totalUpi: 'ಒಟ್ಟು UPI',
  totalBalance: 'ಒಟ್ಟು ಬಾಕಿ',
  noSheetRows: 'ಆಯ್ಕೆ ಮಾಡಿದ ಫಿಲ್ಟರ್‌ಗಳಿಗೆ ಯಾವುದೇ ಭೇಟಿಗಳಿಲ್ಲ.',
  colDate: 'ದಿನಾಂಕ',
  colSalesman: 'ಸೇಲ್ಸ್‌ಮ್ಯಾನ್',
  colRoute: 'ಮಾರ್ಗ',
  colShop: 'ಅಂಗಡಿ',
  colArea: 'ಏರಿಯಾ',
  colCheckIn: 'ಚೆಕ್-ಇನ್',
  colCheckOut: 'ಚೆಕ್-ಔಟ್',
  colStatus: 'ಸ್ಥಿತಿ',
  colProduct: 'ಉತ್ಪನ್ನ',
  colQty: 'ಪ್ರಮಾಣ',
  colSale: 'ಮಾರಾಟ',
  colCash: 'ನಗದು',
  colUpi: 'UPI',
  colBalance: 'ಬಾಕಿ',
  colRemarks: 'ಟಿಪ್ಪಣಿಗಳು',
  colFlag: 'ಫ್ಲಾಗ್',
  colMapLink: 'ನಕ್ಷೆ',
  openMap: 'ನಕ್ಷೆ ತೆರೆಯಿರಿ',
  totalsLabel: 'ಒಟ್ಟು',
  shopEditPostApprovalNote: 'ಪ್ರತಿ ಸ್ಥಳ, ಫೋಟೋ, ವಿವರ ಅಥವಾ ಟಿಪ್ಪಣಿ ಬದಲಾವಣೆಯನ್ನು ಅಡ್ಮಿನ್‌ಗಾಗಿ ದಾಖಲಿಸಲಾಗುತ್ತದೆ. ಸ್ಥಿತಿ ಬದಲಾಯಿಸಲಾಗುವುದಿಲ್ಲ.',
  rowsLabel: 'ಸಾಲುಗಳು',
  bengaluruOverview: 'ಬೆಂಗಳೂರು ಪೂರ್ಣ ನೋಟ',
  coverageLayers: 'ಕವರೇಜ್ ಲೇಯರ್‌ಗಳು',
  layerMappedRoads: 'ನಕ್ಷೆಯ ರಸ್ತೆಗಳು (OpenStreetMap)',
  layerApprovedShops: 'ಅನುಮೋದಿತ ಅಂಗಡಿಗಳು',
  layerPendingShops: 'ಬಾಕಿ ಅಂಗಡಿಗಳು',
  layerVisitedShops: 'ಭೇಟಿ ನೀಡಿದ ಅಂಗಡಿಗಳು',
  layerAssignedRoutes: 'ನಿಯೋಜಿತ ಮಾರ್ಗ ರೇಖೆಗಳು',
  coverageDisclaimer:
    'ನಕ್ಷೆಯ ರಸ್ತೆಗಳು OpenStreetMap ಡೇಟಾವನ್ನು ತೋರಿಸುತ್ತವೆ, ಅಂಗಡಿ ಕವರೇಜ್ ಅಲ್ಲ. ನೋಂದಾಯಿತ ಅಂಗಡಿ ಇಲ್ಲದಿದ್ದರೆ ಗ್ರಾಹಕರು ಇಲ್ಲವೆಂದು ಅರ್ಥವಲ್ಲ.',
  connectorStraightLineNote: 'ತುಂಡು ರೇಖೆಗಳು ಸ್ಟಾಪ್ ಕ್ರಮವನ್ನು ಮಾತ್ರ ತೋರಿಸುತ್ತವೆ (ರಸ್ತೆ ಮಾರ್ಗವಲ್ಲ).',
  mapSearchPlaceholder: 'ಅಂಗಡಿ, ರಸ್ತೆ ಅಥವಾ ಸ್ಥಳ ಹುಡುಕಿ...',
  mapSearchNoResults: 'ಹೊಂದುವ ಅಂಗಡಿಗಳು ಅಥವಾ ಲೋಡ್ ಆದ ನಕ್ಷೆ ಸ್ಥಳಗಳು ಕಂಡುಬಂದಿಲ್ಲ.',
  mapSearchLocalHint: 'ನೋಂದಾಯಿತ ಅಂಗಡಿಗಳು ಮತ್ತು ಲೋಡ್ ಆದ ನಕ್ಷೆ ಟೈಲ್‌ಗಳಲ್ಲಿ ಹುಡುಕಲಾಗುತ್ತಿದೆ.',
  mapSearchPhotonHint: 'ಅಂಗಡಿಗಳು, ನಕ್ಷೆ ಟೈಲ್‌ಗಳು ಮತ್ತು Photon ನಲ್ಲಿ ಹುಡುಕಲಾಗುತ್ತಿದೆ.',
  mapTileError: 'ನಕ್ಷೆ ಟೈಲ್‌ಗಳು ಲೋಡ್ ಆಗಲಿಲ್ಲ. ಇಂಟರ್ನೆಟ್ ಪರಿಶೀಲಿಸಿ ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ.',
  keepLastStopFixed: 'ಕೊನೆಯ ಸ್ಟಾಪ್ ಬದಲಾಯಿಸಬೇಡಿ',
  roadRoutingNotConfigured:
    'ರಸ್ತೆ ರೂಟಿಂಗ್ ಸರ್ವರ್ (Valhalla / OSRM) ಕಾನ್ಫಿಗರ್ ಮಾಡಿಲ್ಲ. ನೇರ-ದೂರ ಕ್ರಮ ಲಭ್ಯವಿದೆ, ಆದರೆ ಅದು ರಸ್ತೆ-ಮಾರ್ಗ ಆಪ್ಟಿಮೈಸೇಶನ್ ಅಲ್ಲ.',
  roadRoutingError: 'ಕಾನ್ಫಿಗರ್ ಮಾಡಿದ ಸರ್ವರ್‌ನಿಂದ ರಸ್ತೆ ಮಾರ್ಗ ಲೆಕ್ಕಿಸಲಾಗಲಿಲ್ಲ.',
  roadDistanceLabel: 'ರಸ್ತೆ ದೂರ',
  straightLineOrderBtn: 'ನೇರ ದೂರದ ಕ್ರಮ',
  roadOptimiseBtn: 'ರಸ್ತೆ ಮೂಲಕ ಉತ್ತಮಗೊಳಿಸಿ',
  roadOptimisedToast: 'ನಿಜವಾದ ರಸ್ತೆ-ಜಾಲ ದೂರದಿಂದ ಮಾರ್ಗ ಉತ್ತಮಗೊಳಿಸಲಾಗಿದೆ.',
  roadRouteActiveLabel: 'ರಸ್ತೆ ಮಾರ್ಗ',
  routeLineLegendStraight: 'ನೇರ-ದೂರ ಸ್ಟಾಪ್ ಕ್ರಮ',
  routeLineLegendRoad: 'ರಸ್ತೆ-ಜಾಲ ಮಾರ್ಗ',
  clustersHint: 'ಅಂಗಡಿ ಗುಂಪುಗಳನ್ನು ತೆರೆಯಲು ಜೂಮ್ ಮಾಡಿ',
  syncStatusAllSynced: 'ಎಲ್ಲಾ ಬದಲಾವಣೆಗಳು ಸಿಂಕ್ ಆಗಿವೆ',
  syncStatusLocalOnly: 'ಫೋನ್‌ನಲ್ಲಿ ಮಾತ್ರ ಉಳಿಸಲಾಗಿದೆ — ಇನ್ನೂ ಕ್ಲೌಡ್‌ಗೆ ಸಿಂಕ್ ಆಗಿಲ್ಲ',
  syncStatusPendingCount: 'ಸಿಂಕ್ ಬಾಕಿ',
  syncStatusSyncingCount: 'ಸಿಂಕ್ ಆಗುತ್ತಿದೆ...',
  syncStatusFailedCount: 'ವಿಫಲವಾಗಿದೆ',
  syncStatusAttentionCount: 'ಗಮನ ಅಗತ್ಯ',
  syncStatusLastSynced: 'ಕೊನೆಯ ಸಿಂಕ್',
  syncRetryNow: 'ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ',
  syncDismiss: 'ತೆಗೆದುಹಾಕಿ',
  syncConflictNote: 'ಸರ್ವರ್‌ನಲ್ಲಿ ಹೊಸ ಆವೃತ್ತಿ ಇದೆ. ಮರುಪ್ರಯತ್ನಿಸುವ ಮೊದಲು ಪರಿಶೀಲಿಸಿ.',
  syncOpShop: 'ಅಂಗಡಿ',
  syncOpVisit: 'ಭೇಟಿ',
  syncOpSale: 'ಮಾರಾಟ',
  syncDetailsToggle: 'ವಿವರಗಳು',
  syncSignOutWarning: 'ಈ ಫೋನ್‌ನಲ್ಲಿ ಸಿಂಕ್ ಆಗದ ಬದಲಾವಣೆಗಳಿವೆ. ಅವು ನಿಮ್ಮ ಖಾತೆಗೆ ಉಳಿಯುತ್ತವೆ, ಆದರೆ ನೀವು ಆನ್‌ಲೈನ್‌ನಲ್ಲಿ ಮತ್ತೆ ಲಾಗಿನ್ ಆಗುವವರೆಗೆ ಸರ್ವರ್‌ಗೆ ತಲುಪುವುದಿಲ್ಲ. ಈಗಲೇ ಲಾಗ್‌ಔಟ್ ಮಾಡಬೇಕೆ?',
  syncSavedLocallyOnly: 'ಈ ಫೋನ್‌ನಲ್ಲಿ ಉಳಿಸಲಾಗಿದೆ (ಇನ್ನೂ ಕ್ಲೌಡ್‌ನಲ್ಲಿ ಇಲ್ಲ).',
  sheetViewRegister: 'ಶೀಟ್ ರಿಜಿಸ್ಟರ್',
  sheetViewCloseout: 'ದಿನದ ಕ್ಲೋಸ್‌ಔಟ್',
  closeoutTitle: 'ದೈನಂದಿನ ಕಾರ್ಯಾಚರಣೆ ಮತ್ತು ಕ್ಲೋಸ್‌ಔಟ್',
  closeoutSubtitle: 'ದಾಖಲಾದ ಭೇಟಿ ಮತ್ತು ಮಾರಾಟಗಳಿಂದ ಒಟ್ಟು ಮೊತ್ತ, ಸೇಲ್ಸ್‌ಮನ್ ವಿವರ ಮತ್ತು ಸಮನ್ವಯ.',
  filterFromDate: 'ಇಂದ (IST)',
  filterToDate: 'ವರೆಗೆ (IST)',
  filterAllStatuses: 'ಎಲ್ಲಾ ಸ್ಥಿತಿಗಳು',
  todayBtn: 'ಇಂದು',
  metricCompletedVisits: 'ಪೂರ್ಣ ಭೇಟಿಗಳು',
  metricNoSaleVisits: 'ಮಾರಾಟ ಇಲ್ಲ ಭೇಟಿ',
  metricSkippedVisits: 'ಬಿಟ್ಟ ಭೇಟಿಗಳು',
  metricAssignedStops: 'ನಿಗದಿತ ಸ್ಟಾಪ್‌ಗಳು',
  metricCompletionPct: 'ಪೂರ್ಣತೆ',
  salesBySalesmanTitle: 'ಸೇಲ್ಸ್‌ಮನ್ ಪ್ರಕಾರ ಮಾರಾಟ',
  salesByDayTitle: 'ದಿನದ ಪ್ರಕಾರ ಮಾರಾಟ (IST)',
  salesmanBreakdownHint: 'ವಿವರ ನೋಡಲು ಸೇಲ್ಸ್‌ಮನ್ ಸಾಲಿನ ಮೇಲೆ ಒತ್ತಿ.',
  reconciliationTitle: 'ಸಮನ್ವಯ ಪರಿಶೀಲನೆ',
  reconOutstandingBalances: 'ಬಾಕಿ ಉಳಿದ ಮೊತ್ತಗಳು',
  reconUnusualPayments: 'ಅಸಾಮಾನ್ಯ ಪಾವತಿ ನಮೂದುಗಳು',
  reconIncompleteVisits: 'ಅಪೂರ್ಣ / ತೆರೆದ ಭೇಟಿಗಳು',
  reconFlaggedVisits: 'ಫ್ಲ್ಯಾಗ್ ಆದ ಭೇಟಿಗಳು',
  reconFailedSyncs: 'ಬಾಕಿ / ವಿಫಲ ಆಫ್‌ಲೈನ್ ಸಿಂಕ್‌ಗಳು',
  reconNone: 'ಎಲ್ಲವೂ ಸರಿಯಾಗಿದೆ — ಯಾವುದೇ ಸಮಸ್ಯೆ ಇಲ್ಲ.',
  exportJsonSnapshot: 'JSON ಸ್ನ್ಯಾಪ್‌ಶಾಟ್ ಡೌನ್‌ಲೋಡ್',
  exportJsonDisclaimer: 'ಲೋಡ್ ಆದ ದಾಖಲೆಗಳನ್ನು ಮಾತ್ರ ರಫ್ತು ಮಾಡುತ್ತದೆ — ಪೂರ್ಣ Firestore ಬ್ಯಾಕಪ್ ಅಲ್ಲ (ಫೋಟೋ, ಲಾಗಿನ್, ರೂಲ್ಸ್ ಸೇರಿರುವುದಿಲ್ಲ).',
  phaseStatusActive: 'ಸಕ್ರಿಯ',
  phaseStatusReady: 'ಬಲಪಡಿಸಲಾಗಿದೆ',
  skippedSaleError: 'ಬಿಟ್ಟ ಭೇಟಿಗೆ ಮಾರಾಟ ನಮೂದು ಸೇರಿಸಲಾಗುವುದಿಲ್ಲ.',
  sheetLoadingAll: 'ಎಲ್ಲಾ ದಾಖಲೆಗಳನ್ನು ಲೋಡ್ ಮಾಡಲಾಗುತ್ತಿದೆ…',
  sheetLoadError: 'Firestore ನಿಂದ ಎಲ್ಲಾ ದಾಖಲೆಗಳನ್ನು ಲೋಡ್ ಮಾಡಲಾಗಲಿಲ್ಲ. ಮರುಲೋಡ್ ಆಗುವವರೆಗೆ ಮೊತ್ತಗಳನ್ನು ಮರೆಮಾಡಲಾಗಿದೆ.',
  sheetTruncatedWarning: 'ದಾಖಲೆಗಳ ಸುರಕ್ಷತಾ ಮಿತಿ ತಲುಪಿದೆ. ಪೂರ್ಣ ಮೊತ್ತಕ್ಕಾಗಿ ದಿನಾಂಕ ಫಿಲ್ಟರ್ ಕಡಿಮೆ ಮಾಡಿ.',
  sheetReloadRecords: 'ಮರುಲೋಡ್ ಮಾಡಿ',
  exportShopsCsv: 'CSV ರಫ್ತು',
  shopsExportedToast: '{count} ಅಂಗಡಿಗಳನ್ನು CSV ಗೆ ರಫ್ತು ಮಾಡಲಾಗಿದೆ.',
  navigateGoogleMaps: 'Google Maps ನಲ್ಲಿ ದಾರಿ ತೋರಿಸಿ',
  locationUnavailableGps: 'ಸ್ಥಳ ಲಭ್ಯವಿಲ್ಲ — ಮೊದಲು ಅಂಗಡಿಯ GPS ಸ್ಥಾನವನ್ನು ಸೇರಿಸಿ ಅಥವಾ ನವೀಕರಿಸಿ.',
  navigateNextStop: 'ಮುಂದಿನ ನಿಲ್ದಾಣಕ್ಕೆ ದಾರಿ ತೋರಿಸಿ',
  lastAdminProtected: 'ಈ ಸಂಸ್ಥೆಯ ಕೊನೆಯ ಸಕ್ರಿಯ ಅಡ್ಮಿನ್ ಅನ್ನು ತೆಗೆದುಹಾಕಲು ಅಥವಾ ನಿಷ್ಕ್ರಿಯಗೊಳಿಸಲು ಸಾಧ್ಯವಿಲ್ಲ.',
  adminsSectionTitle: 'ಸಂಸ್ಥೆಯ ಅಡ್ಮಿನ್‌ಗಳು',
  salesmenSectionTitle: 'ಫೀಲ್ಡ್ ಸೇಲ್ಸ್‌ಮನ್‌ಗಳು',
  pendingApprovalTab: 'ಅನುಮೋದನೆ ಬಾಕಿ',
  activeTab: 'ಸಕ್ರಿಯ',
  suspendedTab: 'ಅಮಾನತು',
  rejectedTab: 'ತಿರಸ್ಕೃತ',
  rejectUser: 'ತಿರಸ್ಕರಿಸಿ',
  reactivateUser: 'ಮರುಸಕ್ರಿಯಗೊಳಿಸಿ',
  suspendUser: 'ಅಮಾನತುಗೊಳಿಸಿ',
  searchTeamPlaceholder: 'ಹೆಸರು, ಇಮೇಲ್ ಅಥವಾ ಫೋನ್ ಮೂಲಕ ಹುಡುಕಿ…',
  assignedRoutesLabel: 'ರೂಟ್‌ಗಳು',
  unassignedLabel: 'ನಿಯೋಜಿಸಿಲ್ಲ',
  teamConfirmProceed: 'ಬದಲಾವಣೆ ದೃಢೀಕರಿಸಿ',
  teamConfirmCancel: 'ರದ್ದುಮಾಡಿ',
  teamRejectionReasonPlaceholder: 'ತಿರಸ್ಕರಣೆಗೆ ಐಚ್ಛಿಕ ಕಾರಣ',
  previousPage: 'ಹಿಂದಿನದು',
  nextPage: 'ಮುಂದಿನದು',
  navTravelModeTitle: 'Google Maps ಪ್ರಯಾಣ ವಿಧಾನ',
  navModeDriving: 'ವಾಹನ (Driving)',
  navModeTwoWheeler: 'ದ್ವಿಚಕ್ರ',
  navModeWalking: 'ನಡಿಗೆ',
  accountRejectedTitle: 'ಪ್ರವೇಶ ವಿನಂತಿ ತಿರಸ್ಕೃತವಾಗಿದೆ',
  accountRejectedDesc:
    'ಸಂಸ್ಥೆಯ ಅಡ್ಮಿನ್ ಈ ಸೇಲ್ಸ್‌ಮನ್ ಪ್ರವೇಶ ವಿನಂತಿಯನ್ನು ತಿರಸ್ಕರಿಸಿದ್ದಾರೆ. ದಯವಿಟ್ಟು ನಿಮ್ಮ ಅಡ್ಮಿನ್ ಅವರನ್ನು ಸಂಪರ್ಕಿಸಿ.',
  accountSuspendedTitle: 'ಖಾತೆ ಅಮಾನತುಗೊಂಡಿದೆ',
  accountSuspendedDesc:
    'ನಿಮ್ಮ ಕರಾವಳಿ ಫೀಲ್ಡ್ ಪ್ರವೇಶವನ್ನು ಅಡ್ಮಿನ್ ಅಮಾನತುಗೊಳಿಸಿದ್ದಾರೆ. ಮರುಸಕ್ರಿಯಗೊಳಿಸಲು ಅಡ್ಮಿನ್ ಅವರನ್ನು ಸಂಪರ್ಕಿಸಿ.',
};

const hi: Translations = {
  appName: 'करावली फ़ील्ड',
  tagline: 'हर गली। हर रुपया।',
  signInTitle: 'अपना बेंगलुरु फ़ील्ड बीट चलाने के लिए साइन इन करें',
  signInSubtitle:
    'पूरे बेंगलुरु के डिस्ट्रीब्यूटर्स व फ़ील्ड सेल्समैन के लिए।',
  signInGoogle: 'Google से साइन इन करें',
  tryPreview: 'सैंपल डेटा के साथ देखें',
  previewNote: 'प्रीव्यू केवल इस फोन पर चलता है। क्लाउड में सेव करने के लिए Google साइन इन करें।',
  previewBanner: 'लोकल प्रीव्यू',
  exitPreview: 'साइन इन',
  switchRole: 'भूमिका बदलें',
  adminRole: 'एडमिन',
  salesmanRole: 'सेल्समैन',
  shops: 'दुकानें',
  map: 'नक्शा',
  list: 'सूची',
  addShop: 'दुकान जोड़ें',
  editShop: 'दुकान बदलें',
  team: 'टीम',
  settings: 'सेटिंग्स',
  approvals: 'मंजूरी',
  all: 'सभी',
  approved: 'मंजूर',
  pendingApproval: 'लंबित',
  rejected: 'अस्वीकृत',
  searchPlaceholder: 'दुकान, मालिक, इलाका, लैंडमार्क, मोबाइल खोजें...',
  noShopsTitle: 'कोई दुकान नहीं मिली',
  noShopsSubtitle: 'GPS लोकेशन का उपयोग कर अपनी पहली बेंगलुरु दुकान जोड़ें।',
  shopName: 'दुकान का नाम',
  shopNamePlaceholder: 'जैसे: श्री लक्ष्मी सुपर मार्ट',
  ownerName: 'मालिक का नाम',
  ownerNamePlaceholder: 'जैसे: मंजुनाथ गौड़ा',
  phone: 'मोबाइल नंबर',
  phonePlaceholder: '10 अंकों का नंबर',
  floorUnit: 'फ़्लोर / दुकान नंबर',
  floorUnitPlaceholder: 'जैसे: ग्राउंड फ़्लोर, दुकान 4',
  street: 'सड़क / गली',
  area: 'इलाका / मोहल्ला',
  areaPlaceholder: 'जैसे: इलाका या मोहल्ला',
  landmark: 'लैंडमार्क / पहचान',
  landmarkPlaceholder: 'जैसे: मेट्रो पिलर 112 के सामने',
  town: 'शहर / कस्बा',
  pinCode: 'पिन कोड',
  locationSection: 'दुकान का स्थान',
  useCurrentLocation: 'मौजूदा लोकेशन लें',
  gettingGps: 'GPS लॉक हो रहा है...',
  gpsWatching: 'GPS सटीकता बेहतर की जा रही है',
  gpsBestLock: 'सबसे सटीक रीडिंग रखी गई',
  useThisPinNow: 'यही पिन अभी चुनें',
  gpsSecondsLeft: 'सेकंड शेष',
  retryGps: 'GPS फिर से लें',
  gpsAccuracyLabel: 'सटीकता',
  gpsWeakWarning: 'सटीकता 20 मीटर से ज़्यादा है। खुले स्थान पर जाकर दोबारा GPS लें।',
  gpsGoodLabel: 'सटीक GPS मिला',
  gpsDragHint: 'सड़कों, लैंडमार्क और इमारतों के लिए ज़ूम करें। सही दुकान द्वार पर पिन खिसकाएँ।',
  gpsPermissionDenied: 'लोकेशन अनुमति बंद है। ब्राउज़र सेटिंग में GPS चालू करें या पिन खुद रखें।',
  gpsUnavailable: 'GPS सिग्नल नहीं मिला। नक्शे पर पिन खुद सेट करें।',
  outsideBengaluruWarning:
    'यह पिन ग्रेटर बेंगलुरु सीमा से बाहर है। आप चाहें तो फिर भी सेव कर सकते हैं।',
  readFromMap: 'सड़क व इलाका पढ़ें',
  pleaseCheck: 'कृपया जाँचें',
  tileGuessNote: 'नक्शे के पास वाले नाम से भरा गया — सड़क और इलाका कृपया जाँचें।',
  tileGuessEmpty: 'इस ज़ूम पर सड़क या इलाके का नाम नहीं मिला। ज़ूम करें या नीचे लिखें।',
  manualAddressHint:
    'OpenFreeMap से सड़क और इलाका अपने आप भरने की कोशिश होगी। लैंडमार्क, दुकान नंबर और पिन कोड खुद लिखें।',
  addressSection: 'पता (बदल सकते हैं)',
  photoSection: 'दुकान की फोटो',
  takePhoto: 'दुकान की फोटो लें',
  changePhoto: 'दूसरी फोटो लें',
  removePhoto: 'हटाएँ',
  photoCompressed: 'साइज कम हुआ',
  duplicateWarningTitle: 'पास में मिलती-जुलती दुकान मौजूद है',
  duplicateHighNote: 'बहुत नज़दीक है या मोबाइल नंबर वही है।',
  duplicateNearbyNote: '250 मीटर के अंदर एक दुकान मौजूद है।',
  duplicatePhoneNote: 'वही मोबाइल नंबर',
  duplicateNameNote: 'मिलता हुआ नाम',
  awayLabel: 'दूर',
  saveShop: 'दुकान सेव करें',
  savingShop: 'सेव हो रहा है...',
  submitForApproval: 'एडमिन मंजूरी के लिए भेजें',
  cancel: 'रद्द करें',
  approve: 'मंजूर करें',
  reject: 'अस्वीकार करें',
  rejectionReasonPlaceholder: 'अस्वीकार करने का कारण (वैकल्पिक)',
  confirmReject: 'अस्वीकार की पुष्टि करें',
  navigate: 'रास्ता देखें',
  pendingGeocode: 'पता जाँचें',
  syncPending: 'सिंक बाकी',
  offlineBanner: 'ऑफलाइन मोड — नई दुकानें फोन पर सेव होंगी और ऑनलाइन होने पर सिंक होंगी।',
  onlineLabel: 'ऑनलाइन',
  offlineLabel: 'ऑफलाइन',
  language: 'भाषा',
  signOut: 'साइन आउट',
  installApp: 'ऐप इंस्टॉल करें',
  installOnIOS: 'iPhone पर इंस्टॉल',
  iosGuideTitle: 'iPhone पर करावली फ़ील्ड इंस्टॉल करें',
  iosGuideStep1: 'Safari में Share बटन दबाएँ।',
  iosGuideStep2: 'नीचे जाकर Add to Home Screen चुनें।',
  close: 'बंद करें',
  teamTitle: 'टीम और भूमिकाएँ',
  teamSubtitle: 'एडमिन सभी दुकानों को मंजूर करते हैं। सेल्समैन केवल अपनी दुकानें देखते और जोड़ते हैं।',
  active: 'सक्रिय',
  inactive: 'निष्क्रिय',
  makeAdmin: 'एडमिन बनाएँ',
  makeSalesman: 'सेल्समैन बनाएँ',
  activate: 'सक्रिय करें',
  deactivate: 'निष्क्रिय करें',
  approveUser: 'मंजूर करें',
  disableUser: 'बंद करें',
  pendingApprovalStatus: 'मंजूरी का इंतज़ार',
  waitingApprovalTitle: 'एडमिन की मंजूरी का इंतज़ार है',
  waitingApprovalDesc:
    'आपका खाता बन गया है, लेकिन दुकानें देखने या जोड़ने से पहले एडमिन की मंजूरी ज़रूरी है।',
  waitingApprovalRefresh: 'मंजूरी की स्थिति जाँचें',
  waitingApprovalSignedInAs: 'साइन इन ईमेल',
  waitingApprovalStillPending: 'अभी भी एडमिन की मंजूरी का इंतज़ार है।',
  phasesTitle: 'विकास चरण',
  phase1Label: '1. लॉगिन, भूमिकाएँ, दुकानें, लोकेशन',
  phase2Label: '2. रूट और विजिट',
  phase3Label: '3. बिक्री, भुगतान, रसीद',
  phase4Label: '4. स्टॉक, दिन बंद, ऑफलाइन',
  phase5Label: '5. रिपोर्ट, लक्ष्य, स्कीम',
  phase1Status: 'अभी चालू',
  upcomingStatus: 'अगला चरण',
  addedBy: 'जोड़ा गया',
  deleteShop: 'हटाएँ',
  confirmDeleteShop: 'क्या यह दुकान हमेशा के लिए हटा दें?',
  errShopName: 'दुकान का नाम लिखें (कम से कम 2 अक्षर)।',
  errOwnerName: 'मालिक का नाम लिखें।',
  errPhone: 'सही 10 अंकों का मोबाइल नंबर लिखें।',
  errPin: 'पिन कोड 6 अंकों का होना चाहिए।',
  errLocation: 'GPS लें या नक्शे पर स्थान चुनें।',
  shopSavedApproved: 'दुकान सेव होकर सूची में जुड़ गई।',
  shopSavedPending: 'दुकान भेजी गई। एडमिन की मंजूरी का इंतज़ार है।',
  shopSavedOffline: 'ऑफलाइन सेव हुई। ऑनलाइन होने पर अपने आप सिंक होगी।',
  shopApprovedToast: 'दुकान मंजूर हो गई।',
  shopRejectedToast: 'दुकान अस्वीकार की गई।',
  osmAttribution: 'OpenFreeMap · OpenStreetMap',
  viewDetails: 'विवरण',
  backToShops: 'दुकानों पर लौटें',
  you: 'आप',
  loginMapTitle: 'ओपन-सोर्स बेंगलुरु नक्शा',
  loginMapDesc: 'MapLibre + OpenFreeMap, 15 सेकंड GPS लॉक, 20 मी चेतावनी — कोई API शुल्क नहीं।',
  routes: 'रूट',
  todayRoute: 'आज का रूट',
  manageRoutes: 'रूट प्रबंधन',
  visitsAndFlags: 'विजिट व फ़्लैग',
  newRoute: 'नया रूट',
  editRoute: 'रूट बदलें',
  deleteRoute: 'हटाएँ',
  confirmDeleteRoute: 'क्या यह रूट हटा दें? पुरानी विजिट सुरक्षित रहेंगी।',
  routeName: 'रूट का नाम',
  routeNamePlaceholder: 'जैसे: सोमवार - पूर्वी रूट',
  assignSalesman: 'नियुक्त सेल्समैन',
  selectSalesman: 'सेल्समैन चुनें',
  repeatLabel: 'दोहराव',
  repeatWeekly: 'साप्ताहिक',
  repeatFortnightly: 'पाक्षिक (15 दिन)',
  repeatMonthly: 'मासिक',
  startDate: 'शुरू करने की तारीख (IST)',
  weekdaysLabel: 'सप्ताह के दिन',
  weekdayShort: ['रवि', 'सोम', 'मंगल', 'बुध', 'गुरु', 'शुक्र', 'शनि'],
  approvedShopsOnly: 'रूट में केवल मंजूर दुकानें ही जोड़ी जा सकती हैं।',
  pickShopsTitle: 'दुकानें चुनें',
  routeOrderTitle: 'विजिट क्रम',
  optimiseRoute: 'रूट ऑप्टिमाइज़ करें',
  routeOptimisedToast: 'सीधी दूरी के हिसाब से सबसे नज़दीकी क्रम बनाया गया।',
  moveUp: 'ऊपर',
  moveDown: 'नीचे',
  removeStop: 'हटाएँ',
  totalDistanceLabel: 'सीधी दूरी',
  saveRoute: 'रूट सेव करें',
  noRoutesTitle: 'अभी कोई रूट नहीं',
  noRoutesSubtitle: 'मंजूर दुकानों के साथ अपना पहला रूट बनाएँ और सेल्समैन को दें।',
  noApprovedShopsForRoute: 'रूट बनाने से पहले कम से कम एक दुकान मंजूर करें।',
  errRouteName: 'रूट का नाम लिखें (कम से कम 2 अक्षर)।',
  errRouteSalesman: 'एक सेल्समैन चुनें।',
  errRouteWeekdays: 'कम से कम एक दिन चुनें।',
  errRouteShops: 'कम से कम एक मंजूर दुकान चुनें।',
  errRouteDate: 'सही तारीख चुनें।',
  routeSavedToast: 'रूट सेव हो गया।',
  routeDeletedToast: 'रूट हटाया गया। पुरानी विजिट सुरक्षित रहीं।',
  noTodayRoutesTitle: 'आज कोई रूट नहीं है',
  noTodayRoutesSubtitle: 'आज (भारत समय) के लिए आपको कोई रूट नहीं दिया गया है।',
  progressOf: 'में से',
  visitStatusPending: 'बाकी',
  visitStatusOpen: 'चेक-इन चालू',
  visitStatusVisited: 'विजिट हो गई',
  visitStatusNoSale: 'बिक्री नहीं',
  visitStatusSkipped: 'छोड़ी गई',
  checkIn: 'चेक इन',
  checkOut: 'चेक आउट',
  skipShop: 'छोड़ें',
  noSaleOption: 'बिक्री नहीं',
  completedSaleOption: 'विजिट हो गई',
  openVisitBanner: 'एक विजिट अभी खुली है',
  oneOpenVisitError: 'पहले मौजूदा खुली विजिट से चेक आउट करें।',
  distanceFromShop: 'दुकान से दूरी',
  flagFarFromShop: 'दुकान से 100 मीटर से अधिक दूर',
  flagPoorGps: 'GPS सटीकता 20 मीटर से ज़्यादा है',
  flagReasonLabel: 'कारण (एडमिन फ़्लैग के लिए)',
  flagReasonPlaceholder: 'दूरी या GPS कम होने का कारण लिखें',
  skipReasonLabel: 'छोड़ने का कारण',
  skipReasonPlaceholder: 'जैसे: दुकान बंद थी',
  noSaleReasonLabel: 'बिक्री न होने का कारण',
  noSaleReasonPlaceholder: 'जैसे: स्टॉक पूरा था, मालिक नहीं थे',
  remarkLabel: 'टिप्पणी (वैकल्पिक)',
  remarkPlaceholder: 'एडमिन के लिए कोई नोट',
  confirmCheckIn: 'चेक इन करें',
  confirmCheckOut: 'चेक आउट करें',
  confirmSkip: 'छोड़ने की पुष्टि करें',
  errReasonRequired: 'कृपया कारण लिखें।',
  flaggedLabel: 'फ़्लैग किया गया',
  plannedLabel: 'तय',
  visitedLabel: 'विजिट',
  skippedLabel: 'छोड़ी',
  checkInTime: 'चेक-इन',
  checkOutTime: 'चेक-आउट',
  indiaTimeNote: 'भारत समय (IST)',
  filterAllRoutes: 'सभी रूट',
  filterAllSalesmen: 'सभी सेल्समैन',
  filterDateLabel: 'तारीख (IST)',
  noVisitsForDate: 'इस तारीख के लिए कोई विजिट नहीं है।',
  shopLabel: 'दुकान',
  routeMapLabel: 'रूट नक्शा',
  pickOnMapHint: 'जोड़ने या हटाने के लिए मंजूर दुकान के पिन पर टैप करें।',
  gpsCapturingVisit: 'GPS लिया जा रहा है...',
  gpsManualFallbackVisit: 'GPS नहीं मिला — एडमिन जाँच के लिए फ़्लैग होगा।',
  visitCheckedInToast: 'चेक इन हो गया।',
  visitCheckedOutToast: 'चेक आउट हो गया।',
  visitSkippedToast: 'दुकान छोड़ी गई।',
  assignedViaRoute: 'रूट',
  routeStopsCount: 'दुकानें',
  showFlaggedOnly: 'सिर्फ फ़्लैग',
  notAssignedTitle: 'असाइन नहीं',
  snapshotPreservedNote: 'रूट बदलने पर भी पुरानी विजिट वैसी ही रहती हैं।',
  shopRemarksLabel: 'दुकान टिप्पणी',
  shopRemarksPlaceholder: 'समय, डिलीवरी या अन्य ज़रूरी नोट',
  history: 'इतिहास',
  shopHistoryTitle: 'दुकान बदलाव इतिहास',
  saleHistoryTitle: 'बिक्री बदलाव इतिहास',
  noChangesLogged: 'अभी कोई बदलाव दर्ज नहीं है।',
  changedByLabel: 'बदला गया',
  oldValueLabel: 'पुराना',
  newValueLabel: 'नया',
  addSale: 'बिक्री जोड़ें',
  editSale: 'बिक्री बदलें',
  saleEntryTitle: 'बिक्री प्रविष्टि',
  productLabel: 'उत्पाद',
  productPlaceholder: 'जैसे: सनफ्लावर ऑयल 1L बॉक्स',
  quantityLabel: 'मात्रा',
  saleAmountLabel: 'बिक्री राशि (₹)',
  cashLabel: 'नकद (₹)',
  upiLabel: 'UPI (₹)',
  balanceLabel: 'बकाया (₹)',
  extraRemarkLabel: 'अतिरिक्त टिप्पणी',
  extraRemarkPlaceholder: 'फ़ॉलो-अप नोट या भुगतान तारीख',
  saveSale: 'बिक्री सेव करें',
  saleSavedToast: 'बिक्री प्रविष्टि सेव हुई।',
  errProductRequired: 'उत्पाद का नाम लिखें।',
  errNegativeOrInvalid: 'संख्या 0 या उससे अधिक होनी चाहिए।',
  errOverpayment: 'नकद + UPI बिक्री राशि से ज़्यादा नहीं हो सकता।',
  sameDayEditNote: 'सेल्समैन यह प्रविष्टि केवल आज (IST) बदल सकते हैं।',
  adminOnlyPastSale: 'पिछले दिनों की प्रविष्टियाँ केवल एडमिन बदल सकते हैं।',
  sheet: 'शीट',
  downloadExcel: 'Excel डाउनलोड',
  allDates: 'सभी तारीखें',
  totalSale: 'कुल बिक्री',
  totalCash: 'कुल नकद',
  totalUpi: 'कुल UPI',
  totalBalance: 'कुल बकाया',
  noSheetRows: 'चुने गए फ़िल्टर के लिए कोई विजिट नहीं मिली।',
  colDate: 'तारीख',
  colSalesman: 'सेल्समैन',
  colRoute: 'रूट',
  colShop: 'दुकान',
  colArea: 'क्षेत्र',
  colCheckIn: 'चेक-इन',
  colCheckOut: 'चेक-आउट',
  colStatus: 'स्थिति',
  colProduct: 'उत्पाद',
  colQty: 'मात्रा',
  colSale: 'बिक्री',
  colCash: 'नकद',
  colUpi: 'UPI',
  colBalance: 'बकाया',
  colRemarks: 'टिप्पणियाँ',
  colFlag: 'फ़्लैग',
  colMapLink: 'नक्शा',
  openMap: 'नक्शा खोलें',
  totalsLabel: 'योग',
  shopEditPostApprovalNote: 'हर स्थान, फ़ोटो, विवरण या टिप्पणी बदलाव एडमिन के लिए दर्ज होता है। स्थिति बदली नहीं जा सकती।',
  rowsLabel: 'पंक्तियाँ',
  bengaluruOverview: 'बेंगलुरु पूरा नक्शा',
  coverageLayers: 'कवरेज लेयर',
  layerMappedRoads: 'नक्शे की सड़कें (OpenStreetMap)',
  layerApprovedShops: 'स्वीकृत दुकानें',
  layerPendingShops: 'पेंडिंग दुकानें',
  layerVisitedShops: 'विज़िट की गई दुकानें',
  layerAssignedRoutes: 'असाइन रूट कनेक्टर',
  coverageDisclaimer:
    'बेसमैप सड़कें OpenStreetMap डेटा दिखाती हैं, दुकान कवरेज नहीं। जहाँ दुकान दर्ज नहीं, वहाँ ग्राहक नहीं हैं ऐसा मतलब नहीं है।',
  connectorStraightLineNote: 'डैश्ड लाइन केवल स्टॉप क्रम दिखाती है (सड़क रूट नहीं)।',
  mapSearchPlaceholder: 'दुकान, सड़क या जगह खोजें...',
  mapSearchNoResults: 'कोई मिलती दुकान या लोड किया नक्शा स्थान नहीं मिला।',
  mapSearchLocalHint: 'दर्ज दुकानों और लोड हुए मैप टाइल्स में खोज रहा है।',
  mapSearchPhotonHint: 'दुकानों, मैप टाइल्स और Photon में खोज रहा है।',
  mapTileError: 'मैप टाइल्स लोड नहीं हो सके। कनेक्शन जांचें या फिर प्रयास करें।',
  keepLastStopFixed: 'आख़िरी स्टॉप तय रखें',
  roadRoutingNotConfigured:
    'रोड-रूटिंग सर्वर (Valhalla / OSRM) सेट नहीं है। सीधी-दूरी क्रम उपलब्ध है, पर यह रोड-रूट ऑप्टिमाइज़ेशन नहीं है।',
  roadRoutingError: 'सेट किए सर्वर से रोड रूट नहीं निकाला जा सका।',
  roadDistanceLabel: 'सड़क दूरी',
  straightLineOrderBtn: 'सीधी दूरी क्रम',
  roadOptimiseBtn: 'सड़क से ऑप्टिमाइज़ करें',
  roadOptimisedToast: 'असली सड़क दूरी से रूट ऑप्टिमाइज़ किया गया।',
  roadRouteActiveLabel: 'सड़क रूट',
  routeLineLegendStraight: 'सीधी दूरी स्टॉप क्रम',
  routeLineLegendRoad: 'सड़क-नेटवर्क रूट',
  clustersHint: 'क्लस्टर खोलने के लिए ज़ूम इन करें',
  syncStatusAllSynced: 'सभी बदलाव सिंक हो चुके हैं',
  syncStatusLocalOnly: 'सिर्फ़ फ़ोन में सेव है — अभी क्लाउड पर सिंक नहीं हुआ',
  syncStatusPendingCount: 'सिंक बाकी',
  syncStatusSyncingCount: 'सिंक हो रहा है...',
  syncStatusFailedCount: 'विफल',
  syncStatusAttentionCount: 'ध्यान दें',
  syncStatusLastSynced: 'अंतिम सिंक',
  syncRetryNow: 'फिर से कोशिश करें',
  syncDismiss: 'हटाएँ',
  syncConflictNote: 'सर्वर पर नया संस्करण मौजूद है। दोबारा कोशिश से पहले जाँचें।',
  syncOpShop: 'दुकान',
  syncOpVisit: 'विजिट',
  syncOpSale: 'बिक्री',
  syncDetailsToggle: 'विवरण',
  syncSignOutWarning: 'इस फ़ोन पर बिना सिंक हुए बदलाव हैं। ये आपके खाते के लिए सुरक्षित रहेंगे, लेकिन ऑनलाइन साइन-इन करने तक सर्वर पर नहीं जाएँगे। क्या फिर भी साइन आउट करें?',
  syncSavedLocallyOnly: 'इस फ़ोन पर सेव हुआ (अभी क्लाउड में नहीं)।',
  sheetViewRegister: 'शीट रजिस्टर',
  sheetViewCloseout: 'दैनिक क्लोज़आउट',
  closeoutTitle: 'दैनिक संचालन और क्लोज़आउट',
  closeoutSubtitle: 'दर्ज विजिट और बिक्री से कुल राशि, सेल्समैन विवरण और मिलान जाँच।',
  filterFromDate: 'तारीख से (IST)',
  filterToDate: 'तारीख तक (IST)',
  filterAllStatuses: 'सभी स्थितियाँ',
  todayBtn: 'आज',
  metricCompletedVisits: 'पूरी विजिट',
  metricNoSaleVisits: 'नो-सेल विजिट',
  metricSkippedVisits: 'छोड़ी गई विजिट',
  metricAssignedStops: 'निर्धारित स्टॉप',
  metricCompletionPct: 'पूर्णता',
  salesBySalesmanTitle: 'सेल्समैन के अनुसार बिक्री',
  salesByDayTitle: 'दिन के अनुसार बिक्री (IST)',
  salesmanBreakdownHint: 'शीट में प्रविष्टियाँ देखने के लिए सेल्समैन पंक्ति पर क्लिक करें।',
  reconciliationTitle: 'मिलान (Reconciliation) जाँच',
  reconOutstandingBalances: 'बकाया राशि वाले बिल',
  reconUnusualPayments: 'असामान्य भुगतान प्रविष्टियाँ',
  reconIncompleteVisits: 'खुली / अधूरी विजिट',
  reconFlaggedVisits: 'फ़्लैग की गई विजिट',
  reconFailedSyncs: 'बाकी / विफल ऑफ़लाइन सिंक',
  reconNone: 'सब ठीक है — कोई समस्या नहीं मिली।',
  exportJsonSnapshot: 'JSON स्नैपशॉट एक्सपोर्ट',
  exportJsonDisclaimer: 'केवल लोड किए गए रिकॉर्ड एक्सपोर्ट करता है — पूर्ण Firestore बैकअप नहीं है (फ़ोटो, लॉगिन व रूल्स शामिल नहीं)।',
  phaseStatusActive: 'सक्रिय',
  phaseStatusReady: 'सुदृढ़',
  skippedSaleError: 'छोड़ी गई विजिट पर बिक्री प्रविष्टि नहीं जोड़ी जा सकती।',
  sheetLoadingAll: 'सभी रिकॉर्ड लोड हो रहे हैं…',
  sheetLoadError: 'Firestore से सभी रिकॉर्ड लोड नहीं हो सके। रीलोड होने तक कुल राशि छिपाई गई है।',
  sheetTruncatedWarning: 'रिकॉर्ड की सुरक्षा सीमा पूरी हो गई। सटीक कुल के लिए तारीख फ़िल्टर सीमित करें।',
  sheetReloadRecords: 'रीलोड करें',
  exportShopsCsv: 'CSV एक्सपोर्ट',
  shopsExportedToast: '{count} दुकानें CSV में एक्सपोर्ट की गईं।',
  navigateGoogleMaps: 'Google Maps से रास्ता देखें',
  locationUnavailableGps: 'लोकेशन उपलब्ध नहीं है — पहले दुकान की GPS लोकेशन जोड़ें या अपडेट करें।',
  navigateNextStop: 'अगले स्टॉप के लिए नेविगेट करें',
  lastAdminProtected: 'इस संगठन के अंतिम सक्रिय एडमिन को हटाया या निष्क्रिय नहीं किया जा सकता।',
  adminsSectionTitle: 'संगठन के एडमिन',
  salesmenSectionTitle: 'फ़ील्ड सेल्समैन',
  pendingApprovalTab: 'मंजूरी लंबित',
  activeTab: 'सक्रिय',
  suspendedTab: 'निलंबित',
  rejectedTab: 'अस्वीकृत',
  rejectUser: 'अस्वीकार करें',
  reactivateUser: 'पुनः सक्रिय करें',
  suspendUser: 'निलंबित करें',
  searchTeamPlaceholder: 'नाम, ईमेल या फ़ोन से सेल्समैन खोजें…',
  assignedRoutesLabel: 'रूट',
  unassignedLabel: 'असाइन नहीं',
  teamConfirmProceed: 'बदलाव की पुष्टि करें',
  teamConfirmCancel: 'रद्द करें',
  teamRejectionReasonPlaceholder: 'अस्वीकृति का वैकल्पिक कारण',
  previousPage: 'पिछला',
  nextPage: 'अगला',
  navTravelModeTitle: 'Google Maps नेविगेशन मोड',
  navModeDriving: 'ड्राइविंग',
  navModeTwoWheeler: 'दोपहिया',
  navModeWalking: 'पैदल',
  accountRejectedTitle: 'एक्सेस अनुरोध स्वीकृत नहीं हुआ',
  accountRejectedDesc:
    'संगठन के एडमिन ने इस सेल्समैन एक्सेस अनुरोध को अस्वीकार कर दिया है। कृपया अपने एडमिन से संपर्क करें।',
  accountSuspendedTitle: 'खाता निलंबित है',
  accountSuspendedDesc:
    'आपका करावली फ़ील्ड एक्सेस फिलहाल एडमिन द्वारा निलंबित है। पुनः सक्रिय करने के लिए एडमिन से संपर्क करें।',
};

export const TRANSLATIONS: Record<LanguageCode, Translations> = { en, kn, hi };

export const LANGUAGE_OPTIONS: { code: LanguageCode; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'kn', label: 'ಕನ್ನಡ' },
  { code: 'hi', label: 'हिन्दी' },
];
