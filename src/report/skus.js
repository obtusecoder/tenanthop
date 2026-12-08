'use strict';
// Friendly names for common Microsoft licence codes. Anything not listed is shown
// from its code with underscores turned into spaces.

const NAMES = {
  O365_BUSINESS_ESSENTIALS: 'Microsoft 365 Business Basic',
  O365_BUSINESS_PREMIUM: 'Microsoft 365 Business Standard',
  SPB: 'Microsoft 365 Business Premium',
  SMB_BUSINESS_PREMIUM: 'Microsoft 365 Business Standard',
  SMB_BUSINESS_ESSENTIALS: 'Microsoft 365 Business Basic',
  O365_BUSINESS: 'Microsoft 365 Apps for business',
  SMB_BUSINESS: 'Microsoft 365 Apps for business',
  OFFICESUBSCRIPTION: 'Microsoft 365 Apps for enterprise',
  STANDARDPACK: 'Office 365 E1',
  ENTERPRISEPACK: 'Office 365 E3',
  ENTERPRISEPREMIUM: 'Office 365 E5',
  ENTERPRISEPREMIUM_NOPSTNCONF: 'Office 365 E5 (no Audio Conferencing)',
  DESKLESSPACK: 'Office 365 F3',
  SPE_E3: 'Microsoft 365 E3',
  SPE_E5: 'Microsoft 365 E5',
  SPE_F1: 'Microsoft 365 F3',
  M365_F1: 'Microsoft 365 F1',
  O365_w_o_Teams_Bundle_M3: 'Microsoft 365 E3 (no Teams)',
  O365_w_o_Teams_Bundle_M5: 'Microsoft 365 E5 (no Teams)',
  Microsoft_365_E3_EEA_no_Teams: 'Microsoft 365 E3 EEA (no Teams)',
  Microsoft_365_Business_Premium_EEA_no_Teams: 'Microsoft 365 Business Premium EEA (no Teams)',
  Microsoft_365_Business_Standard_EEA_no_Teams: 'Microsoft 365 Business Standard EEA (no Teams)',
  Microsoft_365_Business_Basic_EEA_no_Teams: 'Microsoft 365 Business Basic EEA (no Teams)',
  EXCHANGESTANDARD: 'Exchange Online (Plan 1)',
  EXCHANGEENTERPRISE: 'Exchange Online (Plan 2)',
  EXCHANGEDESKLESS: 'Exchange Online Kiosk',
  EXCHANGEESSENTIALS: 'Exchange Online Essentials',
  EXCHANGEARCHIVE_ADDON: 'Exchange Online Archiving',
  EXCHANGEARCHIVE: 'Exchange Online Archiving',
  EOP_ENTERPRISE: 'Exchange Online Protection',
  ATP_ENTERPRISE: 'Microsoft Defender for Office 365 (Plan 1)',
  THREAT_INTELLIGENCE: 'Microsoft Defender for Office 365 (Plan 2)',
  DEFENDER_ENDPOINT_P1: 'Microsoft Defender for Endpoint P1',
  WIN_DEF_ATP: 'Microsoft Defender for Endpoint P2',
  MDATP_XPLAT: 'Microsoft Defender for Endpoint P2',
  Microsoft_Defender_for_Business: 'Microsoft Defender for Business',
  EMS: 'Enterprise Mobility + Security E3',
  EMSPREMIUM: 'Enterprise Mobility + Security E5',
  AAD_PREMIUM: 'Microsoft Entra ID P1',
  AAD_PREMIUM_P2: 'Microsoft Entra ID P2',
  INTUNE_A: 'Microsoft Intune Plan 1',
  INTUNE_A_D: 'Microsoft Intune Basic Mobility',
  WIN10_PRO_ENT_SUB: 'Windows 10/11 Enterprise E3',
  WIN10_VDA_E3: 'Windows 10/11 Enterprise E3',
  WIN10_VDA_E5: 'Windows 10/11 Enterprise E5',
  WINDOWS_STORE: 'Windows Store for Business',
  FLOW_FREE: 'Power Automate Free',
  POWERAPPS_VIRAL: 'Power Apps Plan 2 Trial',
  POWERAPPS_DEV: 'Power Apps Developer',
  POWER_BI_STANDARD: 'Power BI (free)',
  POWER_BI_PRO: 'Power BI Pro',
  PBI_PREMIUM_PER_USER: 'Power BI Premium Per User',
  TEAMS_EXPLORATORY: 'Microsoft Teams Exploratory',
  Microsoft_Teams_Exploratory_Dept: 'Microsoft Teams Exploratory',
  TEAMS_FREE: 'Microsoft Teams (free)',
  Microsoft_Teams_Premium: 'Microsoft Teams Premium',
  Microsoft_Teams_Enterprise_New: 'Microsoft Teams Enterprise',
  Teams_Ess: 'Microsoft Teams Essentials',
  TEAMS_ESSENTIALS_AAD: 'Microsoft Teams Essentials',
  MCOEV: 'Teams Phone Standard',
  MCOEV_TELSTRA: 'Teams Phone Standard',
  MCOPSTN1: 'Teams Domestic Calling Plan',
  MCOPSTN2: 'Teams Domestic and International Calling Plan',
  MCOPSTN_5: 'Teams Domestic Calling Plan (120 min)',
  MCOPSTNC: 'Communications Credits',
  MCOMEETADV: 'Teams Audio Conferencing',
  PHONESYSTEM_VIRTUALUSER: 'Teams Phone Resource Account',
  MCOCAP: 'Teams Shared Devices',
  MTR_PREM: 'Teams Rooms Premium',
  Microsoft_Teams_Rooms_Pro: 'Teams Rooms Pro',
  Microsoft_Teams_Rooms_Basic: 'Teams Rooms Basic',
  VISIOCLIENT: 'Visio Plan 2',
  VISIOONLINE_PLAN1: 'Visio Plan 1',
  PROJECTPROFESSIONAL: 'Project Plan 3',
  PROJECTPREMIUM: 'Project Plan 5',
  PROJECT_P1: 'Project Plan 1',
  PROJECTESSENTIALS: 'Project Online Essentials',
  SHAREPOINTSTANDARD: 'SharePoint Online (Plan 1)',
  SHAREPOINTENTERPRISE: 'SharePoint Online (Plan 2)',
  SHAREPOINTSTORAGE: 'Office 365 Extra File Storage',
  RIGHTSMANAGEMENT: 'Azure Information Protection P1',
  Microsoft_365_Copilot: 'Microsoft 365 Copilot',
  M365_COPILOT: 'Microsoft 365 Copilot',
  CCIBOTS_PRIVPREV_VIRAL: 'Copilot Studio Trial',
  STREAM: 'Microsoft Stream',
  DYN365_ENTERPRISE_PLAN1: 'Dynamics 365 Customer Engagement Plan',
  DYN365_BUSCENTRAL_ESSENTIAL: 'Dynamics 365 Business Central Essentials',
  DYN365_BUSCENTRAL_PREMIUM: 'Dynamics 365 Business Central Premium',
  RMSBASIC: 'Rights Management Service Basic',
  MICROSOFT_BUSINESS_CENTER: 'Microsoft Business Center',
  UNIVERSAL_PRINT: 'Universal Print',
  CPC_E_2C_4GB_128GB: 'Windows 365 Enterprise 2 vCPU, 4 GB, 128 GB',
  CPC_B_2C_4RAM_128GB: 'Windows 365 Business 2 vCPU, 4 GB, 128 GB',
  M365EDU_A1: 'Microsoft 365 A1',
  M365EDU_A3_FACULTY: 'Microsoft 365 A3 (staff)',
  M365EDU_A3_STUDENT: 'Microsoft 365 A3 (students)',
  STANDARDWOFFPACK_FACULTY: 'Office 365 A1 (staff)',
  STANDARDWOFFPACK_STUDENT: 'Office 365 A1 (students)',
};

// Free and trial SKUs: spare seats of these are not wasted money.
const FREE = /^(FLOW_FREE|POWER_BI_STANDARD|TEAMS_EXPLORATORY|Microsoft_Teams_Exploratory_Dept|TEAMS_FREE|POWERAPPS_VIRAL|POWERAPPS_DEV|WINDOWS_STORE|RMSBASIC|STREAM|CCIBOTS_PRIVPREV_VIRAL|MICROSOFT_BUSINESS_CENTER|.*_VIRAL|.*TRIAL.*|PHONESYSTEM_VIRTUALUSER|MCOPSTNC)$/i;

// Nonprofit grants and donations (free or nearly), going by the licence's code or name. Some
// nonprofit licences use the normal code, so these can also be left out by hand.
const NONPROFIT = /non[\s_-]?profit|\bNPO\b|_NPO|donation|\bgrant\b|_GRANT|charit/i;
function isNonprofit(nameOrCode) {
  return NONPROFIT.test(String(nameOrCode || ''));
}

// Whether a licence is left out of the unused-licence totals (it still shows): your choice
// (leaveOut[name] true or false) wins, otherwise free licences and nonprofit grants are.
function leftOut(l, leaveOut = {}) {
  const choice = leaveOut[l.name];
  if (choice === true || choice === false) return choice;
  return !!l.free || !!l.nonprofit || isNonprofit(l.name);
}
// How a left-out licence is labelled.
function leftOutWhy(l) {
  return l.free ? 'Free' : l.nonprofit || isNonprofit(l.name) ? 'Nonprofit' : 'Not counted';
}

function skuName(part) {
  const p = String(part || '');
  return NAMES[p] || p.replace(/_/g, ' ').trim() || 'Unknown licence';
}

function isFreeSku(part) {
  return FREE.test(String(part || ''));
}

module.exports = { skuName, isFreeSku, isNonprofit, leftOut, leftOutWhy, NAMES };
