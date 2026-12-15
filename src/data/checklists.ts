import {
  ChecklistItemTemplate,
  ConfigListItem,
  Outlet,
} from '../types/audit';

export const MANAGEMENT_PIN = '3560';
export const PORTAL_LOGIN_CODE = '356356';

export const DEFAULT_OUTLETS: Outlet[] = [
  { id: 'outlet-1', number: 1, name: 'Outlet 1 – Shivajinagar', shortName: 'Shivajinagar', isDefault: true, createdBy: 'System' },
  { id: 'outlet-2', number: 2, name: 'Outlet 2 – Kamraj', shortName: 'Kamraj', isDefault: true, createdBy: 'System' },
  { id: 'outlet-3', number: 3, name: 'Outlet 3 – Shantinagar', shortName: 'Shantinagar', isDefault: true, createdBy: 'System' },
  { id: 'outlet-4', number: 4, name: 'Outlet 4 – Bilal Masjid', shortName: 'Bilal Masjid', isDefault: true, createdBy: 'System' },
  { id: 'outlet-5', number: 5, name: 'Outlet 5 – Palace Road', shortName: 'Palace Road', isDefault: true, createdBy: 'System' },
  { id: 'outlet-6', number: 6, name: 'Outlet 6 – Malleshwaram', shortName: 'Malleshwaram', isDefault: true, createdBy: 'System' },
  { id: 'outlet-7', number: 7, name: 'Outlet 7 – Jayanagar', shortName: 'Jayanagar', isDefault: true, createdBy: 'System' },
  { id: 'outlet-8', number: 8, name: 'Outlet 8 – JP Nagar', shortName: 'JP Nagar', isDefault: true, createdBy: 'System' },
  { id: 'outlet-9', number: 9, name: 'Outlet 9 – HBR', shortName: 'HBR', isDefault: true, createdBy: 'System' },
  { id: 'outlet-10', number: 10, name: 'Outlet 10 – RT Nagar New', shortName: 'RT Nagar New', isDefault: true, createdBy: 'System' },
  { id: 'outlet-11', number: 11, name: 'Outlet 11 – RT Nagar Old', shortName: 'RT Nagar Old', isDefault: true, createdBy: 'System' },
  { id: 'outlet-12', number: 12, name: 'Outlet 12 – Banashankari', shortName: 'Banashankari', isDefault: true, createdBy: 'System' },
  { id: 'outlet-13', number: 13, name: 'Outlet 13 – Fraser Town', shortName: 'Fraser Town', isDefault: true, createdBy: 'System' },
  { id: 'outlet-14', number: 14, name: 'Outlet 14 – Hennur', shortName: 'Hennur', isDefault: true, createdBy: 'System' },
  { id: 'outlet-15', number: 15, name: 'Outlet 15 – Lulu Mall', shortName: 'Lulu Mall', isDefault: true, createdBy: 'System' },
];

export const MORNING_CHECKLIST_ITEMS: ChecklistItemTemplate[] = [
  { order: 1, title: 'Main Brand Board – Cleanliness and Visibility', category: 'Hygiene & Cleanliness' },
  { order: 2, title: 'Floor Cleaning and Maintenance', category: 'Hygiene & Cleanliness' },
  { order: 3, title: 'Outlet Opened on Time', category: 'Operations & Readiness' },
  { order: 4, title: 'Table Arrangement and Management', category: 'Operations & Readiness' },
  { order: 5, title: 'Staff Uniform, Personal Hygiene, Nail Trimming and Hand Gloves', category: 'Hygiene & Cleanliness' },
  { order: 6, title: 'Fresh Fruits Received and Quality Checked', category: 'Food Quality & Expiry' },
  { order: 7, title: 'Goods Received and Quantity Verified', category: 'Operations & Readiness' },
  { order: 8, title: 'Ice Quality, Cleanliness and Hygiene Check', category: 'Hygiene & Cleanliness' },
  { order: 9, title: 'Ice Cream Stock Received and Quality Checked', category: 'Food Quality & Expiry' },
  { order: 10, title: 'Expiry Date Check – All Products', category: 'Food Quality & Expiry' },
  { order: 11, title: 'FIFO (First In, First Out) Followed', category: 'Food Quality & Expiry' },
  { order: 12, title: 'Fruit Salad Preparation and Quality Cross-Check', category: 'Food Quality & Expiry' },
  { order: 13, title: 'Lassi and Kulfi Quality Cross-Check', category: 'Food Quality & Expiry' },
  { order: 14, title: 'Matka Lassi Preparation Time Monitored', category: 'Operations & Readiness' },
  { order: 15, title: 'Wastage and Damaged Products Recorded', category: 'Food Quality & Expiry' },
  { order: 16, title: 'Cooking Oil Quality and Condition Cross-Checked', category: 'Food Quality & Expiry' },
  { order: 17, title: 'Cleaning Cloths Washed and Maintained Hygienically', category: 'Hygiene & Cleanliness' },
  { order: 18, title: 'Washing Area and Dustbins Cleaned and Maintained', category: 'Hygiene & Cleanliness' },
  {
    order: 19,
    title: 'All Lights, Electrical Equipment and Home Appliances Checked',
    category: 'Equipment & Machinery',
    hasEquipmentSub: true,
  },
  { order: 20, title: 'Staff Room Cleanliness and Maintenance', category: 'Hygiene & Cleanliness' },
  {
    order: 21,
    title: 'All Food Containers Properly Covered and Stored',
    category: 'Food Storage & Containers',
    hasContainerSub: true,
  },
  {
    order: 22,
    title: "Supervisor's Final Inspection and Approval (Selfie Photo)",
    category: 'Supervisor Verification',
    hasSelfieVerification: true,
  },
];

export const EVENING_CHECKLIST_ITEMS: ChecklistItemTemplate[] = [
  { order: 1, title: 'Main Brand Board – Cleanliness and Visibility', category: 'Hygiene & Cleanliness' },
  { order: 2, title: 'Floor Cleaning and Maintenance', category: 'Hygiene & Cleanliness' },
  { order: 3, title: 'Table Arrangement and Management', category: 'Operations & Readiness' },
  { order: 4, title: 'Staff Uniform, Personal Hygiene, Nail Trimming and Hand Gloves', category: 'Hygiene & Cleanliness' },
  { order: 5, title: 'Fresh Fruits Received and Quality Checked', category: 'Food Quality & Expiry' },
  { order: 6, title: 'Goods Received and Quantity Verified', category: 'Operations & Readiness' },
  { order: 7, title: 'Ice Quality, Cleanliness and Hygiene Check', category: 'Hygiene & Cleanliness' },
  { order: 8, title: 'Fruit Salad Preparation and Quality Cross-Check', category: 'Food Quality & Expiry' },
  { order: 9, title: 'Lassi and Kulfi Quality Cross-Check', category: 'Food Quality & Expiry' },
  { order: 10, title: 'Matka Lassi Preparation Time Monitored', category: 'Operations & Readiness' },
  { order: 11, title: 'Wastage and Damaged Products Recorded', category: 'Food Quality & Expiry' },
  { order: 12, title: 'Cooking Oil Quality and Condition Cross-Checked', category: 'Food Quality & Expiry' },
  { order: 13, title: 'Cleaning Cloths Washed and Maintained Hygienically', category: 'Hygiene & Cleanliness' },
  { order: 14, title: 'Washing Area and Dustbins Cleaned and Maintained', category: 'Hygiene & Cleanliness' },
  {
    order: 15,
    title: 'All Lights, Electrical Equipment and Home Appliances Checked',
    category: 'Equipment & Machinery',
    hasEquipmentSub: true,
  },
  {
    order: 16,
    title: 'All Food Containers Properly Covered and Stored',
    category: 'Food Storage & Containers',
    hasContainerSub: true,
  },
  {
    order: 17,
    title: "Supervisor's Final Inspection and Approval (Selfie Photo)",
    category: 'Supervisor Verification',
    hasSelfieVerification: true,
  },
];

export const DEFAULT_APPLIANCES: ConfigListItem[] = [
  'Deep Freezer',
  'Display Freezer',
  'Refrigerator',
  'Milk Chiller',
  'Mixer Grinder',
  'Juice Mixer',
  'Juicer Machine',
  'Blender',
  'Lassi Preparation Equipment',
  'Kulfi Freezer',
  'Air Conditioner',
  'Exhaust Fan',
  'Ceiling Fans',
  'Lighting and Electrical Fixtures',
  'Water Purifier',
  'Water Dispenser',
  'Water Heater (if available)',
  'POS Machine',
  'Billing Printer',
  'CCTV Cameras',
  'Other outlet-specific electrical appliances',
].map((name, idx) => ({
  id: `app-${idx + 1}`,
  name,
  isDefault: true,
}));

export const DEFAULT_CONTAINERS: ConfigListItem[] = [
  'Siego',
  'Samia',
  'Cherry',
  'Tutti-Frutti',
  'Other food containers',
].map((name, idx) => ({
  id: `cont-${idx + 1}`,
  name,
  isDefault: true,
}));
