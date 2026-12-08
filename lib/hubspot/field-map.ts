/* GENERATED FILE — do not hand-edit. Regenerate with:
     npx tsx scripts/generate-hubspot-field-map.ts "<path to the export directory>"

   Source: /Users/s9n-workmode/Downloads/hubspot-properties-export-contacts-19-other-objects-2026-08-06
   Generated: 2026-08-09

   Two-way HubSpot ↔ GTM Engine field mapping (M79). FIELD_MAPPINGS is one row per usable
   HubSpot property across the 6 objects this CRM has a field-capable home for (contact, company,
   deal, product, quote, invoice); DEF_SPECS is the exact set of custom_field_defs this import
   creates or extends (see app/api/admin/import-hubspot-fields and lib/hubspot/import-plan.ts).
   UNMAPPED_OBJECTS records the other 14 exported objects and why nothing was imported for them. */

import type { CustomFieldEntityType } from "@/lib/db/schema";

export type HubSpotObject = "contact" | "company" | "deal" | "product" | "quote" | "invoice";

export type Disposition =
  | { kind: "builtin"; column: string }
  | { kind: "customField"; key: string }
  | { kind: "skip"; reason: string };

export type HubSpotFieldMapping = {
  object: HubSpotObject;
  internalName: string;
  label: string;
  hubspotType: string;
  enumOptions?: { label: string; value: string }[];
  disposition: Disposition;
};

export type DefSpec = {
  key: string;
  label: string;
  fieldType: string;
  options?: { label: string; value: string }[];
  entityTypes: CustomFieldEntityType[];
};

export const FIELD_MAPPINGS: HubSpotFieldMapping[] = [
  {
    "object": "company",
    "internalName": "about_us",
    "label": "About Us",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "about_us"
    }
  },
  {
    "object": "company",
    "internalName": "address",
    "label": "Street Address",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "address"
    }
  },
  {
    "object": "company",
    "internalName": "address2",
    "label": "Street Address 2",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "address2"
    }
  },
  {
    "object": "company",
    "internalName": "annualrevenue",
    "label": "Annual Revenue",
    "hubspotType": "number",
    "disposition": {
      "kind": "customField",
      "key": "annual_revenue"
    }
  },
  {
    "object": "company",
    "internalName": "city",
    "label": "City",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "city"
    }
  },
  {
    "object": "company",
    "internalName": "closedate",
    "label": "Close Date",
    "hubspotType": "datetime",
    "disposition": {
      "kind": "skip",
      "reason": "Account has no close-date concept in this CRM; the deal's own close date already covers this."
    }
  },
  {
    "object": "company",
    "internalName": "country",
    "label": "Country/Region",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "country"
    }
  },
  {
    "object": "company",
    "internalName": "description",
    "label": "Description",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "description"
    }
  },
  {
    "object": "company",
    "internalName": "domain",
    "label": "Company Domain Name",
    "hubspotType": "string",
    "disposition": {
      "kind": "builtin",
      "column": "accounts.domain"
    }
  },
  {
    "object": "company",
    "internalName": "founded_year",
    "label": "Year Founded",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "founded_year"
    }
  },
  {
    "object": "company",
    "internalName": "industry",
    "label": "Industry",
    "hubspotType": "enumeration",
    "enumOptions": [
      {
        "label": "Accounting",
        "value": "ACCOUNTING"
      },
      {
        "label": "Airlines/Aviation",
        "value": "AIRLINES_AVIATION"
      },
      {
        "label": "Alternative Dispute Resolution",
        "value": "ALTERNATIVE_DISPUTE_RESOLUTION"
      },
      {
        "label": "Alternative Medicine",
        "value": "ALTERNATIVE_MEDICINE"
      },
      {
        "label": "Animation",
        "value": "ANIMATION"
      },
      {
        "label": "Apparel & Fashion",
        "value": "APPAREL_FASHION"
      },
      {
        "label": "Architecture & Planning",
        "value": "ARCHITECTURE_PLANNING"
      },
      {
        "label": "Arts and Crafts",
        "value": "ARTS_AND_CRAFTS"
      },
      {
        "label": "Automotive",
        "value": "AUTOMOTIVE"
      },
      {
        "label": "Aviation & Aerospace",
        "value": "AVIATION_AEROSPACE"
      },
      {
        "label": "Banking",
        "value": "BANKING"
      },
      {
        "label": "Biotechnology",
        "value": "BIOTECHNOLOGY"
      },
      {
        "label": "Broadcast Media",
        "value": "BROADCAST_MEDIA"
      },
      {
        "label": "Building Materials",
        "value": "BUILDING_MATERIALS"
      },
      {
        "label": "Business Supplies and Equipment",
        "value": "BUSINESS_SUPPLIES_AND_EQUIPMENT"
      },
      {
        "label": "Capital Markets",
        "value": "CAPITAL_MARKETS"
      },
      {
        "label": "Chemicals",
        "value": "CHEMICALS"
      },
      {
        "label": "Civic & Social Organization",
        "value": "CIVIC_SOCIAL_ORGANIZATION"
      },
      {
        "label": "Civil Engineering",
        "value": "CIVIL_ENGINEERING"
      },
      {
        "label": "Commercial Real Estate",
        "value": "COMMERCIAL_REAL_ESTATE"
      },
      {
        "label": "Computer & Network Security",
        "value": "COMPUTER_NETWORK_SECURITY"
      },
      {
        "label": "Computer Games",
        "value": "COMPUTER_GAMES"
      },
      {
        "label": "Computer Hardware",
        "value": "COMPUTER_HARDWARE"
      },
      {
        "label": "Computer Networking",
        "value": "COMPUTER_NETWORKING"
      },
      {
        "label": "Computer Software",
        "value": "COMPUTER_SOFTWARE"
      },
      {
        "label": "Internet",
        "value": "INTERNET"
      },
      {
        "label": "Construction",
        "value": "CONSTRUCTION"
      },
      {
        "label": "Consumer Electronics",
        "value": "CONSUMER_ELECTRONICS"
      },
      {
        "label": "Consumer Goods",
        "value": "CONSUMER_GOODS"
      },
      {
        "label": "Consumer Services",
        "value": "CONSUMER_SERVICES"
      },
      {
        "label": "Cosmetics",
        "value": "COSMETICS"
      },
      {
        "label": "Dairy",
        "value": "DAIRY"
      },
      {
        "label": "Defense & Space",
        "value": "DEFENSE_SPACE"
      },
      {
        "label": "Design",
        "value": "DESIGN"
      },
      {
        "label": "Education Management",
        "value": "EDUCATION_MANAGEMENT"
      },
      {
        "label": "E-Learning",
        "value": "E_LEARNING"
      },
      {
        "label": "Electrical/Electronic Manufacturing",
        "value": "ELECTRICAL_ELECTRONIC_MANUFACTURING"
      },
      {
        "label": "Entertainment",
        "value": "ENTERTAINMENT"
      },
      {
        "label": "Environmental Services",
        "value": "ENVIRONMENTAL_SERVICES"
      },
      {
        "label": "Events Services",
        "value": "EVENTS_SERVICES"
      },
      {
        "label": "Executive Office",
        "value": "EXECUTIVE_OFFICE"
      },
      {
        "label": "Facilities Services",
        "value": "FACILITIES_SERVICES"
      },
      {
        "label": "Farming",
        "value": "FARMING"
      },
      {
        "label": "Financial Services",
        "value": "FINANCIAL_SERVICES"
      },
      {
        "label": "Fine Art",
        "value": "FINE_ART"
      },
      {
        "label": "Fishery",
        "value": "FISHERY"
      },
      {
        "label": "Food & Beverages",
        "value": "FOOD_BEVERAGES"
      },
      {
        "label": "Food Production",
        "value": "FOOD_PRODUCTION"
      },
      {
        "label": "Fund-Raising",
        "value": "FUND_RAISING"
      },
      {
        "label": "Furniture",
        "value": "FURNITURE"
      },
      {
        "label": "Gambling & Casinos",
        "value": "GAMBLING_CASINOS"
      },
      {
        "label": "Glass, Ceramics & Concrete",
        "value": "GLASS_CERAMICS_CONCRETE"
      },
      {
        "label": "Government Administration",
        "value": "GOVERNMENT_ADMINISTRATION"
      },
      {
        "label": "Government Relations",
        "value": "GOVERNMENT_RELATIONS"
      },
      {
        "label": "Graphic Design",
        "value": "GRAPHIC_DESIGN"
      },
      {
        "label": "Health, Wellness and Fitness",
        "value": "HEALTH_WELLNESS_AND_FITNESS"
      },
      {
        "label": "Higher Education",
        "value": "HIGHER_EDUCATION"
      },
      {
        "label": "Hospital & Health Care",
        "value": "HOSPITAL_HEALTH_CARE"
      },
      {
        "label": "Hospitality",
        "value": "HOSPITALITY"
      },
      {
        "label": "Human Resources",
        "value": "HUMAN_RESOURCES"
      },
      {
        "label": "Import and Export",
        "value": "IMPORT_AND_EXPORT"
      },
      {
        "label": "Individual & Family Services",
        "value": "INDIVIDUAL_FAMILY_SERVICES"
      },
      {
        "label": "Industrial Automation",
        "value": "INDUSTRIAL_AUTOMATION"
      },
      {
        "label": "Information Services",
        "value": "INFORMATION_SERVICES"
      },
      {
        "label": "Information Technology and Services",
        "value": "INFORMATION_TECHNOLOGY_AND_SERVICES"
      },
      {
        "label": "Insurance",
        "value": "INSURANCE"
      },
      {
        "label": "International Affairs",
        "value": "INTERNATIONAL_AFFAIRS"
      },
      {
        "label": "International Trade and Development",
        "value": "INTERNATIONAL_TRADE_AND_DEVELOPMENT"
      },
      {
        "label": "Investment Banking",
        "value": "INVESTMENT_BANKING"
      },
      {
        "label": "Investment Management",
        "value": "INVESTMENT_MANAGEMENT"
      },
      {
        "label": "Judiciary",
        "value": "JUDICIARY"
      },
      {
        "label": "Law Enforcement",
        "value": "LAW_ENFORCEMENT"
      },
      {
        "label": "Law Practice",
        "value": "LAW_PRACTICE"
      },
      {
        "label": "Legal Services",
        "value": "LEGAL_SERVICES"
      },
      {
        "label": "Legislative Office",
        "value": "LEGISLATIVE_OFFICE"
      },
      {
        "label": "Leisure, Travel & Tourism",
        "value": "LEISURE_TRAVEL_TOURISM"
      },
      {
        "label": "Libraries",
        "value": "LIBRARIES"
      },
      {
        "label": "Logistics and Supply Chain",
        "value": "LOGISTICS_AND_SUPPLY_CHAIN"
      },
      {
        "label": "Luxury Goods & Jewelry",
        "value": "LUXURY_GOODS_JEWELRY"
      },
      {
        "label": "Machinery",
        "value": "MACHINERY"
      },
      {
        "label": "Management Consulting",
        "value": "MANAGEMENT_CONSULTING"
      },
      {
        "label": "Maritime",
        "value": "MARITIME"
      },
      {
        "label": "Market Research",
        "value": "MARKET_RESEARCH"
      },
      {
        "label": "Marketing and Advertising",
        "value": "MARKETING_AND_ADVERTISING"
      },
      {
        "label": "Mechanical or Industrial Engineering",
        "value": "MECHANICAL_OR_INDUSTRIAL_ENGINEERING"
      },
      {
        "label": "Media Production",
        "value": "MEDIA_PRODUCTION"
      },
      {
        "label": "Medical Devices",
        "value": "MEDICAL_DEVICES"
      },
      {
        "label": "Medical Practice",
        "value": "MEDICAL_PRACTICE"
      },
      {
        "label": "Mental Health Care",
        "value": "MENTAL_HEALTH_CARE"
      },
      {
        "label": "Military",
        "value": "MILITARY"
      },
      {
        "label": "Mining & Metals",
        "value": "MINING_METALS"
      },
      {
        "label": "Motion Pictures and Film",
        "value": "MOTION_PICTURES_AND_FILM"
      },
      {
        "label": "Museums and Institutions",
        "value": "MUSEUMS_AND_INSTITUTIONS"
      },
      {
        "label": "Music",
        "value": "MUSIC"
      },
      {
        "label": "Nanotechnology",
        "value": "NANOTECHNOLOGY"
      },
      {
        "label": "Newspapers",
        "value": "NEWSPAPERS"
      },
      {
        "label": "Non-Profit Organization Management",
        "value": "NON_PROFIT_ORGANIZATION_MANAGEMENT"
      },
      {
        "label": "Oil & Energy",
        "value": "OIL_ENERGY"
      },
      {
        "label": "Online Media",
        "value": "ONLINE_MEDIA"
      },
      {
        "label": "Outsourcing/Offshoring",
        "value": "OUTSOURCING_OFFSHORING"
      },
      {
        "label": "Package/Freight Delivery",
        "value": "PACKAGE_FREIGHT_DELIVERY"
      },
      {
        "label": "Packaging and Containers",
        "value": "PACKAGING_AND_CONTAINERS"
      },
      {
        "label": "Paper & Forest Products",
        "value": "PAPER_FOREST_PRODUCTS"
      },
      {
        "label": "Performing Arts",
        "value": "PERFORMING_ARTS"
      },
      {
        "label": "Pharmaceuticals",
        "value": "PHARMACEUTICALS"
      },
      {
        "label": "Philanthropy",
        "value": "PHILANTHROPY"
      },
      {
        "label": "Photography",
        "value": "PHOTOGRAPHY"
      },
      {
        "label": "Plastics",
        "value": "PLASTICS"
      },
      {
        "label": "Political Organization",
        "value": "POLITICAL_ORGANIZATION"
      },
      {
        "label": "Primary/Secondary Education",
        "value": "PRIMARY_SECONDARY_EDUCATION"
      },
      {
        "label": "Printing",
        "value": "PRINTING"
      },
      {
        "label": "Professional Training & Coaching",
        "value": "PROFESSIONAL_TRAINING_COACHING"
      },
      {
        "label": "Program Development",
        "value": "PROGRAM_DEVELOPMENT"
      },
      {
        "label": "Public Policy",
        "value": "PUBLIC_POLICY"
      },
      {
        "label": "Public Relations and Communications",
        "value": "PUBLIC_RELATIONS_AND_COMMUNICATIONS"
      },
      {
        "label": "Public Safety",
        "value": "PUBLIC_SAFETY"
      },
      {
        "label": "Publishing",
        "value": "PUBLISHING"
      },
      {
        "label": "Railroad Manufacture",
        "value": "RAILROAD_MANUFACTURE"
      },
      {
        "label": "Ranching",
        "value": "RANCHING"
      },
      {
        "label": "Real Estate",
        "value": "REAL_ESTATE"
      },
      {
        "label": "Recreational Facilities and Services",
        "value": "RECREATIONAL_FACILITIES_AND_SERVICES"
      },
      {
        "label": "Religious Institutions",
        "value": "RELIGIOUS_INSTITUTIONS"
      },
      {
        "label": "Renewables & Environment",
        "value": "RENEWABLES_ENVIRONMENT"
      },
      {
        "label": "Research",
        "value": "RESEARCH"
      },
      {
        "label": "Restaurants",
        "value": "RESTAURANTS"
      },
      {
        "label": "Retail",
        "value": "RETAIL"
      },
      {
        "label": "Security and Investigations",
        "value": "SECURITY_AND_INVESTIGATIONS"
      },
      {
        "label": "Semiconductors",
        "value": "SEMICONDUCTORS"
      },
      {
        "label": "Shipbuilding",
        "value": "SHIPBUILDING"
      },
      {
        "label": "Sporting Goods",
        "value": "SPORTING_GOODS"
      },
      {
        "label": "Sports",
        "value": "SPORTS"
      },
      {
        "label": "Staffing and Recruiting",
        "value": "STAFFING_AND_RECRUITING"
      },
      {
        "label": "Supermarkets",
        "value": "SUPERMARKETS"
      },
      {
        "label": "Telecommunications",
        "value": "TELECOMMUNICATIONS"
      },
      {
        "label": "Textiles",
        "value": "TEXTILES"
      },
      {
        "label": "Think Tanks",
        "value": "THINK_TANKS"
      },
      {
        "label": "Tobacco",
        "value": "TOBACCO"
      },
      {
        "label": "Translation and Localization",
        "value": "TRANSLATION_AND_LOCALIZATION"
      },
      {
        "label": "Transportation/Trucking/Railroad",
        "value": "TRANSPORTATION_TRUCKING_RAILROAD"
      },
      {
        "label": "Utilities",
        "value": "UTILITIES"
      },
      {
        "label": "Venture Capital & Private Equity",
        "value": "VENTURE_CAPITAL_PRIVATE_EQUITY"
      },
      {
        "label": "Veterinary",
        "value": "VETERINARY"
      },
      {
        "label": "Warehousing",
        "value": "WAREHOUSING"
      },
      {
        "label": "Wholesale",
        "value": "WHOLESALE"
      },
      {
        "label": "Wine and Spirits",
        "value": "WINE_AND_SPIRITS"
      },
      {
        "label": "Wireless",
        "value": "WIRELESS"
      },
      {
        "label": "Writing and Editing",
        "value": "WRITING_AND_EDITING"
      },
      {
        "label": "Mobile Games",
        "value": "MOBILE_GAMES"
      }
    ],
    "disposition": {
      "kind": "customField",
      "key": "industry"
    }
  },
  {
    "object": "company",
    "internalName": "is_public",
    "label": "Is Public",
    "hubspotType": "bool",
    "disposition": {
      "kind": "customField",
      "key": "is_public"
    }
  },
  {
    "object": "company",
    "internalName": "lifecyclestage",
    "label": "Lifecycle Stage",
    "hubspotType": "enumeration",
    "enumOptions": [],
    "disposition": {
      "kind": "builtin",
      "column": "accounts.lifecycle"
    }
  },
  {
    "object": "company",
    "internalName": "name",
    "label": "Company name",
    "hubspotType": "string",
    "disposition": {
      "kind": "builtin",
      "column": "accounts.name"
    }
  },
  {
    "object": "company",
    "internalName": "numberofemployees",
    "label": "Number of Employees",
    "hubspotType": "number",
    "disposition": {
      "kind": "customField",
      "key": "employees"
    }
  },
  {
    "object": "company",
    "internalName": "phone",
    "label": "Phone Number",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "phone"
    }
  },
  {
    "object": "company",
    "internalName": "state",
    "label": "State/Region",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "state"
    }
  },
  {
    "object": "company",
    "internalName": "timezone",
    "label": "Time Zone",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "timezone"
    }
  },
  {
    "object": "company",
    "internalName": "total_money_raised",
    "label": "Total Money Raised",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "total_money_raised"
    }
  },
  {
    "object": "company",
    "internalName": "type",
    "label": "Type",
    "hubspotType": "enumeration",
    "enumOptions": [
      {
        "label": "Prospect",
        "value": "PROSPECT"
      },
      {
        "label": "Partner",
        "value": "PARTNER"
      },
      {
        "label": "Reseller",
        "value": "RESELLER"
      },
      {
        "label": "Vendor",
        "value": "VENDOR"
      },
      {
        "label": "Other",
        "value": "OTHER"
      }
    ],
    "disposition": {
      "kind": "customField",
      "key": "type"
    }
  },
  {
    "object": "company",
    "internalName": "web_technologies",
    "label": "Web Technologies",
    "hubspotType": "enumeration",
    "enumOptions": [
      {
        "label": "1&1 Hosting",
        "value": "1_and_1_hosting"
      },
      {
        "label": "3d Cart",
        "value": "3d_cart"
      },
      {
        "label": "Acquisio",
        "value": "acquisio"
      },
      {
        "label": "Activecampaign",
        "value": "activecampaign"
      },
      {
        "label": "Add To Any",
        "value": "add_to_any"
      },
      {
        "label": "Adobe Business Catalyst",
        "value": "adobe_business_catalyst"
      },
      {
        "label": "Adobe Connect",
        "value": "adobe_connect"
      },
      {
        "label": "Adobe Dynamic Tag Management",
        "value": "adobe_dynamic_tag_management"
      },
      {
        "label": "AdRoll",
        "value": "adroll"
      },
      {
        "label": "Airbrake",
        "value": "airbrake"
      },
      {
        "label": "Akamai",
        "value": "akamai"
      },
      {
        "label": "Akamai DNS",
        "value": "akamai_dns"
      },
      {
        "label": "Alexa",
        "value": "alexa"
      },
      {
        "label": "Altocloud",
        "value": "altocloud"
      },
      {
        "label": "Amazon Associates",
        "value": "amazon_associates"
      },
      {
        "label": "Amazon Payments",
        "value": "amazon_payments"
      },
      {
        "label": "Amazon S3",
        "value": "amazon_s3"
      },
      {
        "label": "Amazon Simple Email Service",
        "value": "amazon_ses"
      },
      {
        "label": "amCharts",
        "value": "amcharts"
      },
      {
        "label": "Amplitude",
        "value": "amplitude"
      },
      {
        "label": "Android",
        "value": "android"
      },
      {
        "label": "Apache",
        "value": "apache"
      },
      {
        "label": "App Nexus",
        "value": "app_nexus"
      },
      {
        "label": "Appboy",
        "value": "appboy"
      },
      {
        "label": "Appcues",
        "value": "appcues"
      },
      {
        "label": "AppDynamics",
        "value": "appdynamics"
      },
      {
        "label": "Apteligent",
        "value": "apteligent"
      },
      {
        "label": "ASP.Net",
        "value": "asp_net"
      },
      {
        "label": "Attribution",
        "value": "attribution"
      },
      {
        "label": "Authorizenet",
        "value": "authorizenet"
      },
      {
        "label": "Autopilot",
        "value": "autopilot"
      },
      {
        "label": "Aweber",
        "value": "aweber"
      },
      {
        "label": "Amazon Web Services",
        "value": "aws_ec2"
      },
      {
        "label": "Route 53",
        "value": "aws_route_53"
      },
      {
        "label": "Bazaarvoice",
        "value": "bazaarvoice"
      },
      {
        "label": "Benchmarkemail",
        "value": "benchmarkemail"
      },
      {
        "label": "Big Cartel",
        "value": "big_cartel"
      },
      {
        "label": "Bigcommerce",
        "value": "bigcommerce"
      },
      {
        "label": "Bing Ads",
        "value": "bing_ads"
      },
      {
        "label": "Bing Advertiser",
        "value": "bing_advertiser"
      },
      {
        "label": "Bing Maps",
        "value": "bing_maps"
      },
      {
        "label": "Bloomreach",
        "value": "bloomreach"
      },
      {
        "label": "Bluehost Hosting",
        "value": "bluehost_hosting"
      },
      {
        "label": "Braintree",
        "value": "braintree"
      },
      {
        "label": "Branch",
        "value": "branch"
      },
      {
        "label": "Brightcove",
        "value": "brightcove"
      },
      {
        "label": "Bug Herd",
        "value": "bug_herd"
      },
      {
        "label": "Bugsnag",
        "value": "bugsnag"
      },
      {
        "label": "Calq",
        "value": "calq"
      },
      {
        "label": "Campaignmonitor",
        "value": "campaignmonitor"
      },
      {
        "label": "Castle",
        "value": "castle"
      },
      {
        "label": "CentOS",
        "value": "centos"
      },
      {
        "label": "Chargify",
        "value": "chargify"
      },
      {
        "label": "Chart Beat",
        "value": "chart_beat"
      },
      {
        "label": "Chartio",
        "value": "chartio"
      },
      {
        "label": "Chatlio",
        "value": "chatlio"
      },
      {
        "label": "Chownow",
        "value": "chownow"
      },
      {
        "label": "ClickFunnels",
        "value": "clickfunnels"
      },
      {
        "label": "Clicktale",
        "value": "clicktale"
      },
      {
        "label": "Clicky",
        "value": "clicky"
      },
      {
        "label": "Cloud Flare",
        "value": "cloud_flare"
      },
      {
        "label": "Cloudinary",
        "value": "cloudinary"
      },
      {
        "label": "Commerce Sciences",
        "value": "commerce_sciences"
      },
      {
        "label": "Constant Contact",
        "value": "constant_contact"
      },
      {
        "label": "Contently",
        "value": "contently"
      },
      {
        "label": "Convert Kit",
        "value": "convert_kit"
      },
      {
        "label": "Crazy Egg",
        "value": "crazy_egg"
      },
      {
        "label": "Criteo",
        "value": "criteo"
      },
      {
        "label": "Customer.io",
        "value": "customer_io"
      },
      {
        "label": "Debian",
        "value": "debian"
      },
      {
        "label": "Demandbase",
        "value": "demandbase"
      },
      {
        "label": "Demandware",
        "value": "demandware"
      },
      {
        "label": "Digital Ocean",
        "value": "digital_ocean"
      },
      {
        "label": "Disqus",
        "value": "disqus"
      },
      {
        "label": "Django",
        "value": "django"
      },
      {
        "label": "DNS Made Easy",
        "value": "dns_made_easy"
      },
      {
        "label": "DoubleClick Ads",
        "value": "double_click"
      },
      {
        "label": "DoubleClick Advertiser",
        "value": "double_click_advertiser"
      },
      {
        "label": "DreamHost Hosting",
        "value": "dreamhost_hosting"
      },
      {
        "label": "Drift",
        "value": "drift"
      },
      {
        "label": "Drip",
        "value": "drip"
      },
      {
        "label": "Drupal",
        "value": "drupal"
      },
      {
        "label": "Dwolla",
        "value": "dwolla"
      },
      {
        "label": "Dyn DNS",
        "value": "dyn_dns"
      },
      {
        "label": "Dynamic Yield",
        "value": "dynamic_yield"
      },
      {
        "label": "Ecwid",
        "value": "ecwid"
      },
      {
        "label": "ElasticEmail",
        "value": "elasticemail"
      },
      {
        "label": "Elevio",
        "value": "elevio"
      },
      {
        "label": "Eloqua",
        "value": "eloqua"
      },
      {
        "label": "Errorception",
        "value": "errorception"
      },
      {
        "label": "Express",
        "value": "express"
      },
      {
        "label": "Facebook Advertiser",
        "value": "facebook_advertiser"
      },
      {
        "label": "Facebook Beacon",
        "value": "facebook_beacon"
      },
      {
        "label": "Facebook Comments",
        "value": "facebook_comments"
      },
      {
        "label": "Facebook Connect",
        "value": "facebook_connect"
      },
      {
        "label": "Facebook Like Button",
        "value": "facebook_like_button"
      },
      {
        "label": "Facebook Social Plugins",
        "value": "facebook_social_plugins"
      },
      {
        "label": "Fedora",
        "value": "fedora"
      },
      {
        "label": "Formstack",
        "value": "formstack"
      },
      {
        "label": "FreeBSD",
        "value": "freebsd"
      },
      {
        "label": "Freshdesk",
        "value": "freshdesk"
      },
      {
        "label": "Fullcontact",
        "value": "fullcontact"
      },
      {
        "label": "Fullstory",
        "value": "fullstory"
      },
      {
        "label": "FusionCharts",
        "value": "fusioncharts"
      },
      {
        "label": "Gauges",
        "value": "gauges"
      },
      {
        "label": "Get Satisfaction",
        "value": "get_satisfaction"
      },
      {
        "label": "Go Squared",
        "value": "go_squared"
      },
      {
        "label": "Gocardless",
        "value": "gocardless"
      },
      {
        "label": "GoDaddy Hosting",
        "value": "godaddy_hosting"
      },
      {
        "label": "Godaddy Nameserver",
        "value": "godaddy_nameserver"
      },
      {
        "label": "Google Adsense",
        "value": "google_adsense"
      },
      {
        "label": "Google Adwords",
        "value": "google_adwords"
      },
      {
        "label": "Google Affiliate Network",
        "value": "google_affiliate_network"
      },
      {
        "label": "Google Analytics",
        "value": "google_analytics"
      },
      {
        "label": "Google Apps",
        "value": "google_apps"
      },
      {
        "label": "Google Charts",
        "value": "google_charts"
      },
      {
        "label": "Google Cloud",
        "value": "google_cloud"
      },
      {
        "label": "Google Forms",
        "value": "google_forms"
      },
      {
        "label": "Google Maps",
        "value": "google_maps"
      },
      {
        "label": "Google Tag Manager",
        "value": "google_tag_manager"
      },
      {
        "label": "Google Website Optimizer",
        "value": "google_website_optimizer"
      },
      {
        "label": "Google Widgets",
        "value": "google_widgets"
      },
      {
        "label": "GraphIQ",
        "value": "graphiq"
      },
      {
        "label": "Gravity Forms",
        "value": "gravity_forms"
      },
      {
        "label": "Greenhouse",
        "value": "greenhouse"
      },
      {
        "label": "Heap",
        "value": "heap"
      },
      {
        "label": "Hello Bar",
        "value": "hello_bar"
      },
      {
        "label": "Help Scout",
        "value": "help_scout"
      },
      {
        "label": "Heroku",
        "value": "heroku"
      },
      {
        "label": "Highcharts",
        "value": "highcharts"
      },
      {
        "label": "Hotjar",
        "value": "hotjar"
      },
      {
        "label": "Hoverowl",
        "value": "hoverowl"
      },
      {
        "label": "HubSpot",
        "value": "hubspot"
      },
      {
        "label": "Icims",
        "value": "icims"
      },
      {
        "label": "Indicative",
        "value": "indicative"
      },
      {
        "label": "Infusionsoft",
        "value": "infusionsoft"
      },
      {
        "label": "Inside Sales",
        "value": "inside_sales"
      },
      {
        "label": "Inspectlet",
        "value": "inspectlet"
      },
      {
        "label": "Instagram",
        "value": "instagram"
      },
      {
        "label": "Instagram Links",
        "value": "instagram_links"
      },
      {
        "label": "Instart Logic",
        "value": "instart_logic"
      },
      {
        "label": "Intense Debate",
        "value": "intense_debate"
      },
      {
        "label": "Intercom",
        "value": "intercom"
      },
      {
        "label": "ios",
        "value": "ios"
      },
      {
        "label": "Iterable",
        "value": "iterable"
      },
      {
        "label": "Jobvite",
        "value": "jobvite"
      },
      {
        "label": "Joomla",
        "value": "joomla"
      },
      {
        "label": "Keen IO",
        "value": "keen_io"
      },
      {
        "label": "Kissmetrics",
        "value": "kiss_metrics"
      },
      {
        "label": "Klaviyo",
        "value": "klaviyo"
      },
      {
        "label": "Knowtify",
        "value": "knowtify"
      },
      {
        "label": "Lead Dyno",
        "value": "lead_dyno"
      },
      {
        "label": "Lever",
        "value": "lever"
      },
      {
        "label": "Linkwithin",
        "value": "linkwithin"
      },
      {
        "label": "Linode Hosting",
        "value": "linode_hosting"
      },
      {
        "label": "Live Chat",
        "value": "live_chat"
      },
      {
        "label": "Livefyre",
        "value": "livefyre"
      },
      {
        "label": "Liveramp",
        "value": "liveramp"
      },
      {
        "label": "Localytics",
        "value": "localytics"
      },
      {
        "label": "Looker",
        "value": "looker"
      },
      {
        "label": "Lucky Orange",
        "value": "lucky_orange"
      },
      {
        "label": "Mad Kudu",
        "value": "mad_kudu"
      },
      {
        "label": "Magento",
        "value": "magento"
      },
      {
        "label": "Magento Enterprise",
        "value": "magento_enterprise"
      },
      {
        "label": "Mailchimp",
        "value": "mailchimp"
      },
      {
        "label": "Mailgun",
        "value": "mailgun"
      },
      {
        "label": "Mailjet",
        "value": "mailjet"
      },
      {
        "label": "Mandrill",
        "value": "mandrill"
      },
      {
        "label": "Marketo",
        "value": "marketo"
      },
      {
        "label": "Maxmind",
        "value": "maxmind"
      },
      {
        "label": "Microsoft Azure",
        "value": "microsoft_azure"
      },
      {
        "label": "Microsoft Exchange Online",
        "value": "microsoft_exchange_online"
      },
      {
        "label": "Microsoft Office 365",
        "value": "microsoft_office_365"
      },
      {
        "label": "Mixpanel",
        "value": "mixpanel"
      },
      {
        "label": "Mode",
        "value": "mode"
      },
      {
        "label": "Mouseflow",
        "value": "mouseflow"
      },
      {
        "label": "Mousestats",
        "value": "mousestats"
      },
      {
        "label": "My Site Auditor",
        "value": "my_site_auditor"
      },
      {
        "label": "Namecheap Dns",
        "value": "namecheap_dns"
      },
      {
        "label": "New Relic",
        "value": "new_relic"
      },
      {
        "label": "Nextable",
        "value": "nextable"
      },
      {
        "label": "Nginx",
        "value": "nginx"
      },
      {
        "label": "Nosto",
        "value": "nosto"
      },
      {
        "label": "Olark",
        "value": "olark"
      },
      {
        "label": "Omniconvert",
        "value": "omniconvert"
      },
      {
        "label": "Omniture (Adobe Analytics)",
        "value": "omniture_adobe_analytics"
      },
      {
        "label": "Ooyala",
        "value": "ooyala"
      },
      {
        "label": "Open Table",
        "value": "open_table"
      },
      {
        "label": "Optimizely",
        "value": "optimizely"
      },
      {
        "label": "Optimonk",
        "value": "optimonk"
      },
      {
        "label": "Oscommerce",
        "value": "oscommerce"
      },
      {
        "label": "Outbound",
        "value": "outbound"
      },
      {
        "label": "Outbrain Ads",
        "value": "outbrain_ads"
      },
      {
        "label": "Outlook",
        "value": "outlook"
      },
      {
        "label": "ownerIQ",
        "value": "owneriq"
      },
      {
        "label": "Pardot",
        "value": "pardot"
      },
      {
        "label": "PayPal",
        "value": "paypal"
      },
      {
        "label": "Payza",
        "value": "payza"
      },
      {
        "label": "Perfect Audience",
        "value": "perfect_audience"
      },
      {
        "label": "Periscope Data",
        "value": "periscope_data"
      },
      {
        "label": "Pinterest",
        "value": "pinterest"
      },
      {
        "label": "Piwik",
        "value": "piwik"
      },
      {
        "label": "Postmark",
        "value": "postmark"
      },
      {
        "label": "PowerReviews",
        "value": "powerreviews"
      },
      {
        "label": "Qualaroo",
        "value": "qualaroo"
      },
      {
        "label": "Qualtrics",
        "value": "qualtrics"
      },
      {
        "label": "Quantcast",
        "value": "quantcast"
      },
      {
        "label": "Rackspace",
        "value": "rackspace"
      },
      {
        "label": "Rackspace Email",
        "value": "rackspace_email"
      },
      {
        "label": "Recaptcha",
        "value": "recaptcha"
      },
      {
        "label": "Recruiterbox",
        "value": "recruiterbox"
      },
      {
        "label": "Recurly",
        "value": "recurly"
      },
      {
        "label": "Red Hat",
        "value": "red_hat"
      },
      {
        "label": "ReSRCit",
        "value": "resrcit"
      },
      {
        "label": "Resumator",
        "value": "resumator"
      },
      {
        "label": "RetailRocket",
        "value": "retailrocket"
      },
      {
        "label": "Rollbar",
        "value": "rollbar"
      },
      {
        "label": "Ruby On Rails",
        "value": "ruby_on_rails"
      },
      {
        "label": "Salesforce",
        "value": "salesforce"
      },
      {
        "label": "Salesmachine",
        "value": "salesmachine"
      },
      {
        "label": "Satismeter",
        "value": "satismeter"
      },
      {
        "label": "Segment",
        "value": "segment"
      },
      {
        "label": "Sendgrid",
        "value": "sendgrid"
      },
      {
        "label": "Sentry",
        "value": "sentry"
      },
      {
        "label": "Sessioncam",
        "value": "sessioncam"
      },
      {
        "label": "Sharepoint",
        "value": "sharepoint"
      },
      {
        "label": "Shopify",
        "value": "shopify"
      },
      {
        "label": "Shopware",
        "value": "shopware"
      },
      {
        "label": "Silkroad",
        "value": "silkroad"
      },
      {
        "label": "Simplicant",
        "value": "simplicant"
      },
      {
        "label": "Slack",
        "value": "slack"
      },
      {
        "label": "Smartlook",
        "value": "smartlook"
      },
      {
        "label": "Socket.io",
        "value": "socket_io"
      },
      {
        "label": "Softlayer Hosting",
        "value": "softlayer_hosting"
      },
      {
        "label": "Squarespace",
        "value": "squarespace"
      },
      {
        "label": "SteelHouse",
        "value": "steel_house"
      },
      {
        "label": "Stripe",
        "value": "stripe"
      },
      {
        "label": "Success Factors",
        "value": "success_factors"
      },
      {
        "label": "Survey Monkey",
        "value": "survey_monkey"
      },
      {
        "label": "Tableau",
        "value": "tableau"
      },
      {
        "label": "Taboola Ads",
        "value": "taboola_ads"
      },
      {
        "label": "Taleo",
        "value": "taleo"
      },
      {
        "label": "Talkable",
        "value": "talkable"
      },
      {
        "label": "Tawk",
        "value": "tawk"
      },
      {
        "label": "Tealium",
        "value": "tealium"
      },
      {
        "label": "Totango",
        "value": "totango"
      },
      {
        "label": "Tout",
        "value": "tout"
      },
      {
        "label": "Toutapp",
        "value": "toutapp"
      },
      {
        "label": "TowerData",
        "value": "towerdata"
      },
      {
        "label": "Track JS",
        "value": "track_js"
      },
      {
        "label": "Trustpilot",
        "value": "trustpilot"
      },
      {
        "label": "Twitter Advertiser",
        "value": "twitter_advertiser"
      },
      {
        "label": "Twitter Badge",
        "value": "twitter_badge"
      },
      {
        "label": "Twitter Button",
        "value": "twitter_button"
      },
      {
        "label": "Typeform",
        "value": "typeform"
      },
      {
        "label": "Typekit By Adobe",
        "value": "typekit_by_adobe"
      },
      {
        "label": "Uber Cart",
        "value": "uber_cart"
      },
      {
        "label": "Ubuntu",
        "value": "ubuntu"
      },
      {
        "label": "Ultipro",
        "value": "ultipro"
      },
      {
        "label": "Unix",
        "value": "unix"
      },
      {
        "label": "UserVoice",
        "value": "user_voice"
      },
      {
        "label": "Vero",
        "value": "vero"
      },
      {
        "label": "Verticalresponse",
        "value": "verticalresponse"
      },
      {
        "label": "Video.js",
        "value": "videojs"
      },
      {
        "label": "Vidyard",
        "value": "vidyard"
      },
      {
        "label": "Vimeo",
        "value": "vimeo"
      },
      {
        "label": "Virtue Mart",
        "value": "virtue_mart"
      },
      {
        "label": "Visual Website Optimizer",
        "value": "visual_website_optimizer"
      },
      {
        "label": "Volusion",
        "value": "volusion"
      },
      {
        "label": "WebEngage",
        "value": "webengage"
      },
      {
        "label": "Weebly",
        "value": "weebly"
      },
      {
        "label": "Wistia",
        "value": "wistia"
      },
      {
        "label": "Wix Stores",
        "value": "wix_stores"
      },
      {
        "label": "Woo Commerce",
        "value": "woo_commerce"
      },
      {
        "label": "Woopra",
        "value": "woopra"
      },
      {
        "label": "Wootric",
        "value": "wootric"
      },
      {
        "label": "Wordpress",
        "value": "wordpress"
      },
      {
        "label": "Workable",
        "value": "workable"
      },
      {
        "label": "Wp Engine",
        "value": "wp_engine"
      },
      {
        "label": "Wufoo",
        "value": "wufoo"
      },
      {
        "label": "xt:Commerce",
        "value": "xt_commerce"
      },
      {
        "label": "Yahoo Stores",
        "value": "yahoo_stores"
      },
      {
        "label": "Yandex Metrica",
        "value": "yandex_metrica"
      },
      {
        "label": "Yelp Seatme",
        "value": "yelp_seatme"
      },
      {
        "label": "Yesware",
        "value": "yesware"
      },
      {
        "label": "Yieldify",
        "value": "yieldify"
      },
      {
        "label": "Yotpo",
        "value": "yotpo"
      },
      {
        "label": "Youtube",
        "value": "youtube"
      },
      {
        "label": "Zen Cart",
        "value": "zen_cart"
      },
      {
        "label": "Zendesk",
        "value": "zendesk"
      },
      {
        "label": "Zenreach",
        "value": "zenreach"
      },
      {
        "label": "Zopim",
        "value": "zopim"
      },
      {
        "label": "AB Tasty",
        "value": "a_b__tasty"
      },
      {
        "label": "Act-On",
        "value": "act_on"
      },
      {
        "label": "Adblade",
        "value": "adblade"
      },
      {
        "label": "AddThis",
        "value": "add_this"
      },
      {
        "label": "Adzerk",
        "value": "adzerk"
      },
      {
        "label": "Amazon Cloudfront",
        "value": "amazon__cloudfront"
      },
      {
        "label": "BitGravity",
        "value": "bit_gravity"
      },
      {
        "label": "Bizo",
        "value": "bizo"
      },
      {
        "label": "CDNetworks",
        "value": "c_d_networks"
      },
      {
        "label": "CDNify",
        "value": "c_d_nify"
      },
      {
        "label": "CacheFly",
        "value": "cache_fly"
      },
      {
        "label": "channel intelligence (Google)",
        "value": "channel_intelligence_(_google)"
      },
      {
        "label": "comScore",
        "value": "com_score"
      },
      {
        "label": "ConversionMonk",
        "value": "conversion_monk"
      },
      {
        "label": "Demandforce",
        "value": "demandforce"
      },
      {
        "label": "Distil Networks",
        "value": "distil__networks"
      },
      {
        "label": "Dstillery",
        "value": "dstillery"
      },
      {
        "label": "EdgeCast",
        "value": "edge_cast"
      },
      {
        "label": "F5 BIG-IP",
        "value": "f5__b_i_g__i_p"
      },
      {
        "label": "Fastly",
        "value": "fastly"
      },
      {
        "label": "flashtalking",
        "value": "flashtalking"
      },
      {
        "label": "Foresee",
        "value": "foresee"
      },
      {
        "label": "Formismo",
        "value": "formismo"
      },
      {
        "label": "foxycart",
        "value": "foxycart"
      },
      {
        "label": "GetResponse",
        "value": "get_response"
      },
      {
        "label": "GoDaddy Quick Shopping Cart",
        "value": "go_daddy__quick__shopping__cart"
      },
      {
        "label": "Google Analytics Content Experiment",
        "value": "google__analytics__content__experiment"
      },
      {
        "label": "Gravatar",
        "value": "gravatar"
      },
      {
        "label": "iContact",
        "value": "i_contact"
      },
      {
        "label": "iPerceptions",
        "value": "i_perceptions"
      },
      {
        "label": "Incapsula",
        "value": "incapsula"
      },
      {
        "label": "Insightera",
        "value": "insightera"
      },
      {
        "label": "JBoss",
        "value": "j_boss"
      },
      {
        "label": "Kayako",
        "value": "kayako"
      },
      {
        "label": "LeadFormix",
        "value": "lead_formix"
      },
      {
        "label": "LeadLander",
        "value": "lead_lander"
      },
      {
        "label": "Lexity",
        "value": "lexity"
      },
      {
        "label": "Listrak",
        "value": "listrak"
      },
      {
        "label": "LivePerson",
        "value": "live_person"
      },
      {
        "label": "LoopFuse",
        "value": "loop_fuse"
      },
      {
        "label": "MadCap Software",
        "value": "mad_cap__software"
      },
      {
        "label": "MarkMonitor",
        "value": "mark_monitor"
      },
      {
        "label": "Marketwired Newsroom",
        "value": "marketwired__newsroom"
      },
      {
        "label": "MaxCDN",
        "value": "max_c_d_n"
      },
      {
        "label": "Maxymiser",
        "value": "maxymiser"
      },
      {
        "label": "MediaMath",
        "value": "media_math"
      },
      {
        "label": "MindTouch",
        "value": "mind_touch"
      },
      {
        "label": "Monetate",
        "value": "monetate"
      },
      {
        "label": "Nanigans",
        "value": "nanigans"
      },
      {
        "label": "nrelate",
        "value": "nrelate"
      },
      {
        "label": "Omniture",
        "value": "omniture"
      },
      {
        "label": "OpenCart",
        "value": "open_cart"
      },
      {
        "label": "PHP",
        "value": "p_h_p"
      },
      {
        "label": "Perceptive Software",
        "value": "perceptive__software"
      },
      {
        "label": "pixeleze",
        "value": "pixeleze"
      },
      {
        "label": "Polldaddy",
        "value": "polldaddy"
      },
      {
        "label": "PrestaShop",
        "value": "presta_shop"
      },
      {
        "label": "PubExchange",
        "value": "pub_exchange"
      },
      {
        "label": "QuBit",
        "value": "qubit"
      },
      {
        "label": "RadiumOne",
        "value": "radium_one"
      },
      {
        "label": "Sailthru",
        "value": "sailthru"
      },
      {
        "label": "SalesFUSION",
        "value": "sales_fusion"
      },
      {
        "label": "Salesforce Live Agent",
        "value": "salesforce__live__agent"
      },
      {
        "label": "Salesforce SFDC",
        "value": "salesforce__sfdc"
      },
      {
        "label": "Salesforce Servlet",
        "value": "salesforce__servlet"
      },
      {
        "label": "Salesforce Servlet WebToCase",
        "value": "salesforce__servlet__web_to_case"
      },
      {
        "label": "Salesforce Servlet WebToLead",
        "value": "salesforce__servlet__web_to_lead"
      },
      {
        "label": "Salesforce Visualforce",
        "value": "salesforce__visualforce"
      },
      {
        "label": "Salesforce desk.com",
        "value": "salesforce_desk_com"
      },
      {
        "label": "Salesforce force.com",
        "value": "salesforce_force_com"
      },
      {
        "label": "Salesforce salesforce.com",
        "value": "salesforce_salesforce_com"
      },
      {
        "label": "Salesforce sserv",
        "value": "salesforce_sserv"
      },
      {
        "label": "ShareThis",
        "value": "share_this"
      },
      {
        "label": "SiteScout",
        "value": "site_scout"
      },
      {
        "label": "spiceworks",
        "value": "spiceworks"
      },
      {
        "label": "Sukuri/Cloudproxy",
        "value": "sukuri/_cloudproxy"
      },
      {
        "label": "SurveyGizmo",
        "value": "survey_gizmo"
      },
      {
        "label": "TheFind Upfront",
        "value": "the_find__upfront"
      },
      {
        "label": "TrustKeeper (Trustwave)",
        "value": "trust_keeper_(_trustwave)"
      },
      {
        "label": "Unbounce",
        "value": "unbounce"
      },
      {
        "label": "Varnish",
        "value": "varnish"
      },
      {
        "label": "Velaro",
        "value": "velaro"
      },
      {
        "label": "Verisign",
        "value": "verisign"
      },
      {
        "label": "Vidi Emi",
        "value": "vidi__emi"
      },
      {
        "label": "Visual Vistor",
        "value": "visual__vistor"
      },
      {
        "label": "Vtrenz (Silverpop)",
        "value": "vtrenz_(_silverpop)"
      },
      {
        "label": "WebTrends",
        "value": "web_trends"
      },
      {
        "label": "Webtrends Optimize",
        "value": "webtrends__optimize"
      },
      {
        "label": "WhosOn",
        "value": "whos_on"
      },
      {
        "label": "WordPress Stats",
        "value": "word_press__stats"
      },
      {
        "label": "Yellow Hammer",
        "value": "yellow__hammer"
      },
      {
        "label": "foresightair",
        "value": "foresightair"
      },
      {
        "label": "Acquia",
        "value": "acquia"
      },
      {
        "label": "Action Network",
        "value": "action_network"
      },
      {
        "label": "ActiveDemand",
        "value": "active_demand"
      },
      {
        "label": "Acxiom",
        "value": "acxiom"
      },
      {
        "label": "Adform Advertiser",
        "value": "adform_advertiser"
      },
      {
        "label": "Admeld",
        "value": "admeld"
      },
      {
        "label": "Adobe Experience Manager",
        "value": "adobe_experience_manager"
      },
      {
        "label": "Adobe Marketing Cloud",
        "value": "adobe_marketing_cloud"
      },
      {
        "label": "ADP",
        "value": "adp"
      },
      {
        "label": "Adscale",
        "value": "adscale"
      },
      {
        "label": "Affirm",
        "value": "affirm"
      },
      {
        "label": "Aggregate Knowledge",
        "value": "aggregate_knowledge"
      },
      {
        "label": "Algolia",
        "value": "algolia"
      },
      {
        "label": "Alteryx",
        "value": "alteryx"
      },
      {
        "label": "Apache Apex",
        "value": "apache_apex"
      },
      {
        "label": "Apache Cassandra",
        "value": "apache_cassandra"
      },
      {
        "label": "Apache Hadoop",
        "value": "apache_hadoop"
      },
      {
        "label": "Apache HTTP Server",
        "value": "apache_http_server"
      },
      {
        "label": "Apache Kafka",
        "value": "apache_kafka"
      },
      {
        "label": "Apache Maven",
        "value": "apache_maven"
      },
      {
        "label": "Apache NiFi",
        "value": "apache_nifi"
      },
      {
        "label": "Apache Spark",
        "value": "apache_spark"
      },
      {
        "label": "Apache Storm",
        "value": "apache_storm"
      },
      {
        "label": "Apache Tomcat",
        "value": "apache_tomcat"
      },
      {
        "label": "Appier",
        "value": "appier"
      },
      {
        "label": "Apple Pay",
        "value": "applepay"
      },
      {
        "label": "Atlassian Confluence",
        "value": "atlassian_confluence"
      },
      {
        "label": "Atlassian Crowd",
        "value": "atlassian_crowd"
      },
      {
        "label": "Atlassian Crucible",
        "value": "atlassian_crucible"
      },
      {
        "label": "Atlassian Fisheye",
        "value": "atlassian_fisheye"
      },
      {
        "label": "Atlassian JIRA",
        "value": "atlassian_jira"
      },
      {
        "label": "Attentive",
        "value": "attentive"
      },
      {
        "label": "Attraqt",
        "value": "attraqt"
      },
      {
        "label": "AWS CloudWatch",
        "value": "aws_cloudwatch"
      },
      {
        "label": "AWS DynamoDB",
        "value": "aws_dynamodb"
      },
      {
        "label": "AWS IAM",
        "value": "aws_iam"
      },
      {
        "label": "AWS Kinesis",
        "value": "aws_kinesis"
      },
      {
        "label": "AWS Lambda",
        "value": "aws_lambda"
      },
      {
        "label": "AWS Redshift",
        "value": "aws_redshift"
      },
      {
        "label": "Baidu Analytics",
        "value": "baidu_analytics"
      },
      {
        "label": "BambooHR",
        "value": "bamboohr"
      },
      {
        "label": "Basecamp",
        "value": "basecamp"
      },
      {
        "label": "BlueConic",
        "value": "blueconic"
      },
      {
        "label": "BlueKai",
        "value": "bluekai"
      },
      {
        "label": "Bold Commerce",
        "value": "bold_commerce"
      },
      {
        "label": "Bronto",
        "value": "bronto"
      },
      {
        "label": "Bullhorn",
        "value": "bullhorn"
      },
      {
        "label": "C3 Metrics",
        "value": "c3_metrics"
      },
      {
        "label": "Calendly",
        "value": "calendly"
      },
      {
        "label": "CallRail",
        "value": "callrail"
      },
      {
        "label": "Ceridian",
        "value": "ceridian"
      },
      {
        "label": "Chili Piper",
        "value": "chili_piper"
      },
      {
        "label": "Cision",
        "value": "cision"
      },
      {
        "label": "CJ Affiliate",
        "value": "cj_affiliate"
      },
      {
        "label": "Classy",
        "value": "classy"
      },
      {
        "label": "ClearSlide",
        "value": "clearslide"
      },
      {
        "label": "Cloudera",
        "value": "cloudera"
      },
      {
        "label": "Cludo",
        "value": "cludo"
      },
      {
        "label": "Confluence",
        "value": "confluence"
      },
      {
        "label": "Contentful",
        "value": "contentful"
      },
      {
        "label": "Conversio",
        "value": "conversio"
      },
      {
        "label": "Convertro",
        "value": "convertro"
      },
      {
        "label": "Convio",
        "value": "convio"
      },
      {
        "label": "Couchbase",
        "value": "couchbase"
      },
      {
        "label": "CouchDB",
        "value": "couchdb"
      },
      {
        "label": "Coveo",
        "value": "coveo"
      },
      {
        "label": "Crowdskout",
        "value": "crowdskout"
      },
      {
        "label": "CyberArk",
        "value": "cyberark"
      },
      {
        "label": "CyberSource",
        "value": "cybersource"
      },
      {
        "label": "Dailymotion",
        "value": "dailymotion"
      },
      {
        "label": "Datadog",
        "value": "datadog"
      },
      {
        "label": "DB2",
        "value": "db2"
      },
      {
        "label": "DC Storm",
        "value": "dc_storm"
      },
      {
        "label": "Dell Boomi Atomsphere",
        "value": "dell_boomi_atomsphere"
      },
      {
        "label": "Demandware Analytics",
        "value": "demandware_analytics"
      },
      {
        "label": "Dotmailer",
        "value": "dotmailer"
      },
      {
        "label": "Dropbox",
        "value": "dropbox"
      },
      {
        "label": "Drupal Commerce",
        "value": "drupal_commerce"
      },
      {
        "label": "Dynatrace",
        "value": "dynatrace"
      },
      {
        "label": "Emarsys",
        "value": "emarsys"
      },
      {
        "label": "Ember.js",
        "value": "ember"
      },
      {
        "label": "Emma",
        "value": "emma"
      },
      {
        "label": "Engagio",
        "value": "engagio"
      },
      {
        "label": "Entrust",
        "value": "entrust"
      },
      {
        "label": "Episerver",
        "value": "episerver"
      },
      {
        "label": "Exponea",
        "value": "exponea"
      },
      {
        "label": "Extend",
        "value": "extend"
      },
      {
        "label": "Facebook Conversion Tracking",
        "value": "facebook_conversion_tracking"
      },
      {
        "label": "Facebook Custom Audience",
        "value": "facebook_custom_audience"
      },
      {
        "label": "Facebook Workplace",
        "value": "facebook_workplace"
      },
      {
        "label": "FactSet",
        "value": "factset"
      },
      {
        "label": "FileMaker Pro",
        "value": "filemaker_pro"
      },
      {
        "label": "Five9",
        "value": "five9"
      },
      {
        "label": "Flexera Software",
        "value": "flexera_software"
      },
      {
        "label": "Flowplayer",
        "value": "flowplayer"
      },
      {
        "label": "Fortinet",
        "value": "fortinet"
      },
      {
        "label": "Gainsight",
        "value": "gainsight"
      },
      {
        "label": "Genesys",
        "value": "genesys"
      },
      {
        "label": "Gigya",
        "value": "gigya"
      },
      {
        "label": "GitHub",
        "value": "github"
      },
      {
        "label": "GitLab",
        "value": "gitlab"
      },
      {
        "label": "GoldenGate",
        "value": "goldengate"
      },
      {
        "label": "GoldMine",
        "value": "goldmine"
      },
      {
        "label": "Google Places",
        "value": "google_places"
      },
      {
        "label": "Google Remarketing",
        "value": "google_remarketing"
      },
      {
        "label": "Google Search Appliance",
        "value": "google_search_appliance"
      },
      {
        "label": "Gorgias",
        "value": "gorgias"
      },
      {
        "label": "GoToMeeting",
        "value": "gotomeeting"
      },
      {
        "label": "Grafana",
        "value": "grafana"
      },
      {
        "label": "GroupBy",
        "value": "groupby"
      },
      {
        "label": "HBase",
        "value": "hbase"
      },
      {
        "label": "Hive",
        "value": "hive"
      },
      {
        "label": "Hootsuite",
        "value": "hootsuite"
      },
      {
        "label": "HP Servers",
        "value": "hp_servers"
      },
      {
        "label": "Hull",
        "value": "hull"
      },
      {
        "label": "IBM Cognos",
        "value": "ibm_cognos"
      },
      {
        "label": "IBM InfoSphere",
        "value": "ibm_infosphere"
      },
      {
        "label": "IBM InfoSphere DataStage",
        "value": "ibm_infosphere_datastage"
      },
      {
        "label": "IBM Lotus Domino",
        "value": "ibm_lotus_domino"
      },
      {
        "label": "IBM Lotus Notes",
        "value": "ibm_lotus_notes"
      },
      {
        "label": "IBM WebSphere",
        "value": "ibm_websphere"
      },
      {
        "label": "IBM WebSphere Commerce",
        "value": "ibm_websphere_commerce"
      },
      {
        "label": "Influitive",
        "value": "influitive"
      },
      {
        "label": "Informatica",
        "value": "informatica"
      },
      {
        "label": "Information Builders",
        "value": "information_builders"
      },
      {
        "label": "Instapage",
        "value": "instapage"
      },
      {
        "label": "Interspire",
        "value": "interspire"
      },
      {
        "label": "Invoca",
        "value": "invoca"
      },
      {
        "label": "IPONWEB BidSwitch",
        "value": "iponweb_bidswitch"
      },
      {
        "label": "Jabmo",
        "value": "jabmo"
      },
      {
        "label": "Jahia",
        "value": "jahia"
      },
      {
        "label": "Janrain",
        "value": "janrain"
      },
      {
        "label": "Jaspersoft",
        "value": "jaspersoft"
      },
      {
        "label": "Java",
        "value": "java"
      },
      {
        "label": "JHA Payment Solutions",
        "value": "jha_payment_solutions"
      },
      {
        "label": "Justuno",
        "value": "justuno"
      },
      {
        "label": "JW Player",
        "value": "jw_player"
      },
      {
        "label": "Kaltura",
        "value": "kaltura"
      },
      {
        "label": "Kapost",
        "value": "kapost"
      },
      {
        "label": "Kentico",
        "value": "kentico"
      },
      {
        "label": "Klarna",
        "value": "klarna"
      },
      {
        "label": "Klevu",
        "value": "klevu"
      },
      {
        "label": "Kronos",
        "value": "kronos"
      },
      {
        "label": "LawPay",
        "value": "lawpay"
      },
      {
        "label": "LeadPages",
        "value": "leadpages"
      },
      {
        "label": "Liferay",
        "value": "liferay"
      },
      {
        "label": "Lightspeed",
        "value": "lightspeed"
      },
      {
        "label": "LinkedIn Advertiser",
        "value": "linked_in_advertiser"
      },
      {
        "label": "LiteSpeed",
        "value": "litespeed"
      },
      {
        "label": "LKQD",
        "value": "lkqd"
      },
      {
        "label": "LogRocket",
        "value": "logrocket"
      },
      {
        "label": "Lytics",
        "value": "lytics"
      },
      {
        "label": "Madison Logic",
        "value": "madison_logic"
      },
      {
        "label": "Magento V1",
        "value": "magento_v1"
      },
      {
        "label": "Magento V2",
        "value": "magento_v2"
      },
      {
        "label": "Magnolia CMS",
        "value": "magnolia_cms"
      },
      {
        "label": "MailerLite",
        "value": "mailerlite"
      },
      {
        "label": "Marchex",
        "value": "marchex"
      },
      {
        "label": "Marin",
        "value": "marin"
      },
      {
        "label": "Matomo",
        "value": "matomo"
      },
      {
        "label": "Mavenlink",
        "value": "mavenlink"
      },
      {
        "label": "Medallia",
        "value": "medallia"
      },
      {
        "label": "Media.net",
        "value": "media_net"
      },
      {
        "label": "Meltwater",
        "value": "meltwater"
      },
      {
        "label": "Microsoft Dynamics",
        "value": "microsoft_dynamics"
      },
      {
        "label": "Microsoft Power BI",
        "value": "microsoft_power_bi"
      },
      {
        "label": "Microsoft Project",
        "value": "microsoft_project"
      },
      {
        "label": "Microsoft SQL Server",
        "value": "microsoft_sql_server"
      },
      {
        "label": "Microsoft Team Foundation Server",
        "value": "microsoft_team_foundation_server"
      },
      {
        "label": "Microsoft Teams",
        "value": "microsoft_teams"
      },
      {
        "label": "MicroStrategy",
        "value": "microstrategy"
      },
      {
        "label": "Mindbody",
        "value": "mindbody"
      },
      {
        "label": "MongoDB",
        "value": "mongodb"
      },
      {
        "label": "MonsterCommerce",
        "value": "monstercommerce"
      },
      {
        "label": "MoonClerk",
        "value": "moonclerk"
      },
      {
        "label": "MRP",
        "value": "mrp"
      },
      {
        "label": "Mulberry",
        "value": "mulberry"
      },
      {
        "label": "Mutiny",
        "value": "mutiny"
      },
      {
        "label": "MySQL",
        "value": "mysql"
      },
      {
        "label": "NationBuilder",
        "value": "nation_builder"
      },
      {
        "label": "NCR Retail",
        "value": "ncr_retail"
      },
      {
        "label": "Neo4j",
        "value": "neo4j"
      },
      {
        "label": "NetSuite",
        "value": "netsuite"
      },
      {
        "label": "NetSuite CRM",
        "value": "netsuite_crm"
      },
      {
        "label": "NetSuite SuiteCommerce",
        "value": "netsuite_suitecommerce"
      },
      {
        "label": "Neustar AdAdvisor",
        "value": "neustar_ad_advisor"
      },
      {
        "label": "NICE inContact",
        "value": "nice_incontact"
      },
      {
        "label": "Nimsoft",
        "value": "nimsoft"
      },
      {
        "label": "nopCommerce",
        "value": "nopcommerce"
      },
      {
        "label": "NS1",
        "value": "ns1"
      },
      {
        "label": "Okta",
        "value": "okta"
      },
      {
        "label": "OpenID",
        "value": "openid"
      },
      {
        "label": "OpenX",
        "value": "openx"
      },
      {
        "label": "Oracle Application Server",
        "value": "oracle_application_server"
      },
      {
        "label": "Oracle Business Intelligence",
        "value": "oracle_business_intelligence"
      },
      {
        "label": "Oracle Cash and Treasury Management",
        "value": "oracle_cash_and_treasury_management"
      },
      {
        "label": "Oracle Commerce Cloud",
        "value": "oracle_commerce_cloud"
      },
      {
        "label": "Oracle CRM",
        "value": "oracle_crm"
      },
      {
        "label": "Oracle Data Integrator",
        "value": "oracle_data_integrator"
      },
      {
        "label": "Oracle Endeca",
        "value": "oracle_endeca"
      },
      {
        "label": "Oracle Essbase",
        "value": "oracle_essbase"
      },
      {
        "label": "Oracle Fusion",
        "value": "oracle_fusion"
      },
      {
        "label": "Oracle Human Resources",
        "value": "oracle_human_resources"
      },
      {
        "label": "Oracle Hyperion",
        "value": "oracle_hyperion"
      },
      {
        "label": "Oracle PeopleSoft",
        "value": "oracle_peoplesoft"
      },
      {
        "label": "Oracle WebLogic",
        "value": "oracle_weblogic"
      },
      {
        "label": "OXID",
        "value": "oxid"
      },
      {
        "label": "PagerDuty",
        "value": "pagerduty"
      },
      {
        "label": "Palo Alto Networks",
        "value": "palo_alto_networks"
      },
      {
        "label": "Panopto",
        "value": "panopto"
      },
      {
        "label": "Paychex",
        "value": "paychex"
      },
      {
        "label": "Pentaho",
        "value": "pentaho"
      },
      {
        "label": "PeopleSoft CRM",
        "value": "peoplesoft_crm"
      },
      {
        "label": "PeopleSoft Sales",
        "value": "peoplesoft_sales"
      },
      {
        "label": "Percolate",
        "value": "percolate"
      },
      {
        "label": "Picreel",
        "value": "picreel"
      },
      {
        "label": "Pingdom",
        "value": "pingdom"
      },
      {
        "label": "Pipedrive",
        "value": "pipedrive"
      },
      {
        "label": "Pivotal Tracker",
        "value": "pivotal_tracker"
      },
      {
        "label": "Planisware",
        "value": "planisware"
      },
      {
        "label": "Playwire",
        "value": "playwire"
      },
      {
        "label": "Podio",
        "value": "podio"
      },
      {
        "label": "PostgreSQL",
        "value": "postgresql"
      },
      {
        "label": "Privy",
        "value": "privy"
      },
      {
        "label": "Progress Sitefinity",
        "value": "progress_sitefinity"
      },
      {
        "label": "PubMatic",
        "value": "pubmatic"
      },
      {
        "label": "Qbrick",
        "value": "qbrick"
      },
      {
        "label": "QlikTech",
        "value": "qliktech"
      },
      {
        "label": "QlikView",
        "value": "qlikview"
      },
      {
        "label": "QRadar",
        "value": "qradar"
      },
      {
        "label": "Qualified",
        "value": "qualified"
      },
      {
        "label": "Quest Foglight",
        "value": "quest_foglight"
      },
      {
        "label": "QuickBooks",
        "value": "quickbooks"
      },
      {
        "label": "RabbitMQ",
        "value": "rabbitmq"
      },
      {
        "label": "Raygun",
        "value": "raygun"
      },
      {
        "label": "Rezdy",
        "value": "rezdy"
      },
      {
        "label": "Rezgo",
        "value": "rezgo"
      },
      {
        "label": "RingCentral",
        "value": "ring_central"
      },
      {
        "label": "Robly",
        "value": "robly"
      },
      {
        "label": "Rocketfuel",
        "value": "rocketfuel"
      },
      {
        "label": "RSA SecurID",
        "value": "rsa_securid"
      },
      {
        "label": "Rubicon Project",
        "value": "rubicon_project"
      },
      {
        "label": "Sage 50cloud",
        "value": "sage_50cloud"
      },
      {
        "label": "Sage CRM",
        "value": "sage_crm"
      },
      {
        "label": "Sage Intacct",
        "value": "sage_intacct"
      },
      {
        "label": "Sage Pay",
        "value": "sage_pay"
      },
      {
        "label": "SailPoint",
        "value": "sailpoint"
      },
      {
        "label": "Salesforce DMP",
        "value": "salesforce_dmp"
      },
      {
        "label": "Salesforce Marketing Cloud",
        "value": "salesforce_marketing_cloud"
      },
      {
        "label": "SalesLoft",
        "value": "salesloft"
      },
      {
        "label": "SalesLogix",
        "value": "saleslogix"
      },
      {
        "label": "Salsa",
        "value": "salsa"
      },
      {
        "label": "SAP Business Objects",
        "value": "sap_business_objects"
      },
      {
        "label": "SAP Concur",
        "value": "sap_concur"
      },
      {
        "label": "SAP CRM",
        "value": "sap_crm"
      },
      {
        "label": "SAP Crystal Reports",
        "value": "sap_crystal_reports"
      },
      {
        "label": "SAP HANA",
        "value": "sap_hana"
      },
      {
        "label": "SAP Human Capital Management",
        "value": "sap_human_capital_management"
      },
      {
        "label": "SAP Hybris Marketing",
        "value": "sap_hybris_marketing"
      },
      {
        "label": "SAP Sales Order Management",
        "value": "sap_sales_order_management"
      },
      {
        "label": "SAP Warehouse Management",
        "value": "sap_warehouse_management"
      },
      {
        "label": "SAS Data Integration",
        "value": "sas_data_integration"
      },
      {
        "label": "SAS Enterprise",
        "value": "sas_enterprise"
      },
      {
        "label": "Sendlane",
        "value": "sendlane"
      },
      {
        "label": "ServiceNow",
        "value": "servicenow"
      },
      {
        "label": "SharpSpring",
        "value": "sharp_spring"
      },
      {
        "label": "Shopify Plus",
        "value": "shopify_plus"
      },
      {
        "label": "Sidecar",
        "value": "sidecar"
      },
      {
        "label": "Sitecore",
        "value": "sitecore"
      },
      {
        "label": "Siteimprove Analytics",
        "value": "siteimprove_analytics"
      },
      {
        "label": "6sense",
        "value": "sixsense"
      },
      {
        "label": "Sizmek",
        "value": "sizmek"
      },
      {
        "label": "SmartRecruiters",
        "value": "smartrecruiters"
      },
      {
        "label": "Smartsheet",
        "value": "smartsheet"
      },
      {
        "label": "Smile.io",
        "value": "smileio"
      },
      {
        "label": "SnapLogic",
        "value": "snaplogic"
      },
      {
        "label": "Snowflake",
        "value": "snowflake"
      },
      {
        "label": "Snowplow Analytics",
        "value": "snowplow_analytics"
      },
      {
        "label": "SOASTA",
        "value": "soasta"
      },
      {
        "label": "Sociomantic",
        "value": "sociomantic"
      },
      {
        "label": "SpeedCurve",
        "value": "speedcurve"
      },
      {
        "label": "Splunk",
        "value": "splunk"
      },
      {
        "label": "Sprinklr",
        "value": "sprinklr"
      },
      {
        "label": "Square",
        "value": "square"
      },
      {
        "label": "Squarespace Online Stores",
        "value": "squarespace_online_stores"
      },
      {
        "label": "StackAdapt",
        "value": "stackadapt"
      },
      {
        "label": "StatCounter",
        "value": "statcounter"
      },
      {
        "label": "SugarCRM",
        "value": "sugarcrm"
      },
      {
        "label": "Sumo",
        "value": "sumo"
      },
      {
        "label": "Swell Rewards",
        "value": "swell_rewards"
      },
      {
        "label": "Sybase",
        "value": "sybase"
      },
      {
        "label": "Talend",
        "value": "talend"
      },
      {
        "label": "Teradata",
        "value": "teradata"
      },
      {
        "label": "Terminus",
        "value": "terminus"
      },
      {
        "label": "The Trade Desk",
        "value": "the_trade_desk"
      },
      {
        "label": "Thomson Reuters Eikon",
        "value": "thomson_reuters_eikon"
      },
      {
        "label": "TIBCO EMS",
        "value": "tibco_ems"
      },
      {
        "label": "TIBCO Rendezvous",
        "value": "tibco_rendezvous"
      },
      {
        "label": "TIBCO Spotfire",
        "value": "tibco_spotfire"
      },
      {
        "label": "Top Producer",
        "value": "top_producer"
      },
      {
        "label": "Treasure Data",
        "value": "treasure_data"
      },
      {
        "label": "Trello",
        "value": "trello"
      },
      {
        "label": "Triblio",
        "value": "triblio"
      },
      {
        "label": "Tripleseat",
        "value": "tripleseat"
      },
      {
        "label": "Turn",
        "value": "turn"
      },
      {
        "label": "Twilio",
        "value": "twilio"
      },
      {
        "label": "Unbxd",
        "value": "unbxd"
      },
      {
        "label": "Uptrends",
        "value": "uptrends"
      },
      {
        "label": "Vanco Payment Solutions",
        "value": "vanco_payment_solutions"
      },
      {
        "label": "Visual IQ",
        "value": "visual_iq"
      },
      {
        "label": "VMware Server",
        "value": "vmware_server"
      },
      {
        "label": "vzaar",
        "value": "vzaar"
      },
      {
        "label": "webMethods",
        "value": "webmethods"
      },
      {
        "label": "Weebly eCommerce",
        "value": "weebly_ecommerce"
      },
      {
        "label": "Windows Server",
        "value": "windows_server"
      },
      {
        "label": "Wix",
        "value": "wix"
      },
      {
        "label": "Workamajig",
        "value": "workamajig"
      },
      {
        "label": "Workday",
        "value": "workday"
      },
      {
        "label": "Worldpay",
        "value": "worldpay"
      },
      {
        "label": "Wrike",
        "value": "wrike"
      },
      {
        "label": "Xero",
        "value": "xero"
      },
      {
        "label": "Yext",
        "value": "yext"
      },
      {
        "label": "Zaius",
        "value": "zaius"
      },
      {
        "label": "Zedo",
        "value": "zedo"
      },
      {
        "label": "Zeit Now",
        "value": "zeit_now"
      },
      {
        "label": "Zeniq",
        "value": "zeniq"
      },
      {
        "label": "Zoho CRM",
        "value": "zoho_crm"
      },
      {
        "label": "Zuora",
        "value": "zuora"
      }
    ],
    "disposition": {
      "kind": "skip",
      "reason": "Auto-detected tech-stack list, not manually meaningful in this CRM."
    }
  },
  {
    "object": "company",
    "internalName": "website",
    "label": "Website URL",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "website"
    }
  },
  {
    "object": "company",
    "internalName": "zip",
    "label": "Postal Code",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "zip_postal_code"
    }
  },
  {
    "object": "company",
    "internalName": "hubspot_owner_id",
    "label": "Company owner",
    "hubspotType": "enumeration",
    "enumOptions": [],
    "disposition": {
      "kind": "builtin",
      "column": "accounts.ownerId"
    }
  },
  {
    "object": "company",
    "internalName": "facebook_company_page",
    "label": "Facebook Company Page",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Low-value social link with no in-app usage; only LinkedIn is kept, matching the existing lead/contact LinkedIn precedent."
    }
  },
  {
    "object": "company",
    "internalName": "facebookfans",
    "label": "Facebook Fans",
    "hubspotType": "number",
    "disposition": {
      "kind": "skip",
      "reason": "Social-analytics vanity metric, not business data."
    }
  },
  {
    "object": "company",
    "internalName": "googleplus_page",
    "label": "Google Plus Page",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Google+ was discontinued; dead field."
    }
  },
  {
    "object": "company",
    "internalName": "linkedin_company_page",
    "label": "LinkedIn Company Page",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "linkedin_company_page"
    }
  },
  {
    "object": "company",
    "internalName": "linkedinbio",
    "label": "LinkedIn Bio",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Redundant with About Us / LinkedIn Company Page; no dedicated bio field needed."
    }
  },
  {
    "object": "company",
    "internalName": "twitterbio",
    "label": "Twitter Bio",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Social-analytics field, not business data."
    }
  },
  {
    "object": "company",
    "internalName": "twitterfollowers",
    "label": "Twitter Followers",
    "hubspotType": "number",
    "disposition": {
      "kind": "skip",
      "reason": "Social-analytics vanity metric, not business data."
    }
  },
  {
    "object": "company",
    "internalName": "twitterhandle",
    "label": "Twitter Handle",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "twitterhandle"
    }
  },
  {
    "object": "contact",
    "internalName": "message",
    "label": "Message",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Form-submission message text, not a profile attribute."
    }
  },
  {
    "object": "contact",
    "internalName": "address",
    "label": "Street Address",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "address"
    }
  },
  {
    "object": "contact",
    "internalName": "annualrevenue",
    "label": "Annual Revenue",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "annual_revenue"
    }
  },
  {
    "object": "contact",
    "internalName": "city",
    "label": "City",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "city"
    }
  },
  {
    "object": "contact",
    "internalName": "company",
    "label": "Company Name",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Contact's company relationship is the Account link (accountId), not a free-text field — HubSpot's flat 'Company Name' has no analog once a Contact is linked to a structured Account."
    }
  },
  {
    "object": "contact",
    "internalName": "country",
    "label": "Country/Region",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "country"
    }
  },
  {
    "object": "contact",
    "internalName": "email",
    "label": "Email",
    "hubspotType": "string",
    "disposition": {
      "kind": "builtin",
      "column": "contacts.email"
    }
  },
  {
    "object": "contact",
    "internalName": "fax",
    "label": "Fax Number",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "No fax use case in this CRM."
    }
  },
  {
    "object": "contact",
    "internalName": "firstname",
    "label": "First Name",
    "hubspotType": "string",
    "disposition": {
      "kind": "builtin",
      "column": "contacts.firstName"
    }
  },
  {
    "object": "contact",
    "internalName": "industry",
    "label": "Industry",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "industry"
    }
  },
  {
    "object": "contact",
    "internalName": "jobtitle",
    "label": "Job Title",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "job_title"
    }
  },
  {
    "object": "contact",
    "internalName": "lastname",
    "label": "Last Name",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "last_name"
    }
  },
  {
    "object": "contact",
    "internalName": "lifecyclestage",
    "label": "Lifecycle Stage",
    "hubspotType": "enumeration",
    "enumOptions": [],
    "disposition": {
      "kind": "skip",
      "reason": "Contact has no lifecycle-stage concept in this CRM; lifecycle lives on the Account and pipeline stage lives on the Lead/Opportunity."
    }
  },
  {
    "object": "contact",
    "internalName": "linkedin_account",
    "label": "Linkedin account",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "linkedin"
    }
  },
  {
    "object": "contact",
    "internalName": "mobilephone",
    "label": "Mobile Phone Number",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "mobile"
    }
  },
  {
    "object": "contact",
    "internalName": "numemployees",
    "label": "Number of Employees",
    "hubspotType": "enumeration",
    "enumOptions": [
      {
        "label": "1-5",
        "value": "1-5"
      },
      {
        "label": "5-25",
        "value": "5-25"
      },
      {
        "label": "25-50",
        "value": "25-50"
      },
      {
        "label": "50-100",
        "value": "50-100"
      },
      {
        "label": "100-500",
        "value": "100-500"
      },
      {
        "label": "500-1000",
        "value": "500-1000"
      },
      {
        "label": "1000+",
        "value": "1000+"
      }
    ],
    "disposition": {
      "kind": "skip",
      "reason": "Different bucket scheme (1-5/5-25/…) than the existing no_of_employees select (1-10/11-50/…) — merging them would corrupt option validation for one object or the other; needs a deliberate decision, not an automatic import."
    }
  },
  {
    "object": "contact",
    "internalName": "phone",
    "label": "Phone Number",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "phone"
    }
  },
  {
    "object": "contact",
    "internalName": "salutation",
    "label": "Salutation",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "salutation"
    }
  },
  {
    "object": "contact",
    "internalName": "state",
    "label": "State/Region",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "state"
    }
  },
  {
    "object": "contact",
    "internalName": "twitterhandle",
    "label": "Twitter Username",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "twitterhandle"
    }
  },
  {
    "object": "contact",
    "internalName": "website",
    "label": "Website URL",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "website"
    }
  },
  {
    "object": "contact",
    "internalName": "zip",
    "label": "Postal Code",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "zip_postal_code"
    }
  },
  {
    "object": "contact",
    "internalName": "closedate",
    "label": "Close Date",
    "hubspotType": "datetime",
    "disposition": {
      "kind": "skip",
      "reason": "Redundant with the deal's own close date; not tracked at contact level in this CRM."
    }
  },
  {
    "object": "contact",
    "internalName": "company_size",
    "label": "Company size",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Redundant with the company-level employee count (see company.numberofemployees) and the existing no_of_employees field."
    }
  },
  {
    "object": "contact",
    "internalName": "date_of_birth",
    "label": "Date of birth",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "B2C personal data, not relevant to a B2B GTM CRM."
    }
  },
  {
    "object": "contact",
    "internalName": "degree",
    "label": "Degree",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "B2C education data, not relevant to a B2B GTM CRM."
    }
  },
  {
    "object": "contact",
    "internalName": "field_of_study",
    "label": "Field of study",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "B2C education data, not relevant to a B2B GTM CRM."
    }
  },
  {
    "object": "contact",
    "internalName": "gender",
    "label": "Gender",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "B2C personal data, not relevant to a B2B GTM CRM."
    }
  },
  {
    "object": "contact",
    "internalName": "graduation_date",
    "label": "Graduation date",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "B2C education data, not relevant to a B2B GTM CRM."
    }
  },
  {
    "object": "contact",
    "internalName": "job_function",
    "label": "Job function",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "job_function"
    }
  },
  {
    "object": "contact",
    "internalName": "marital_status",
    "label": "Marital Status",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "B2C personal data, not relevant to a B2B GTM CRM."
    }
  },
  {
    "object": "contact",
    "internalName": "military_status",
    "label": "Military status",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "B2C personal data, not relevant to a B2B GTM CRM."
    }
  },
  {
    "object": "contact",
    "internalName": "relationship_status",
    "label": "Relationship Status",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "B2C personal data, not relevant to a B2B GTM CRM."
    }
  },
  {
    "object": "contact",
    "internalName": "school",
    "label": "School",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "B2C education data, not relevant to a B2B GTM CRM."
    }
  },
  {
    "object": "contact",
    "internalName": "seniority",
    "label": "Seniority",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "seniority"
    }
  },
  {
    "object": "contact",
    "internalName": "start_date",
    "label": "Start date",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "start_date"
    }
  },
  {
    "object": "contact",
    "internalName": "work_email",
    "label": "Work email",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "work_email"
    }
  },
  {
    "object": "contact",
    "internalName": "hubspot_owner_id",
    "label": "Contact owner",
    "hubspotType": "enumeration",
    "enumOptions": [],
    "disposition": {
      "kind": "builtin",
      "column": "contacts.ownerId"
    }
  },
  {
    "object": "deal",
    "internalName": "closed_lost_reason",
    "label": "Closed Lost Reason",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "closed_lost_reason"
    }
  },
  {
    "object": "deal",
    "internalName": "closed_won_reason",
    "label": "Closed Won Reason",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "closed_won_reason"
    }
  },
  {
    "object": "deal",
    "internalName": "dealstage",
    "label": "Deal Stage",
    "hubspotType": "enumeration",
    "enumOptions": [],
    "disposition": {
      "kind": "builtin",
      "column": "opportunities.stageId"
    }
  },
  {
    "object": "deal",
    "internalName": "pipeline",
    "label": "Pipeline",
    "hubspotType": "enumeration",
    "enumOptions": [],
    "disposition": {
      "kind": "skip",
      "reason": "Single-pipeline CRM (opportunity_stages); HubSpot's multi-pipeline concept has no analog here."
    }
  },
  {
    "object": "deal",
    "internalName": "amount",
    "label": "Amount",
    "hubspotType": "number",
    "disposition": {
      "kind": "builtin",
      "column": "opportunities.estimatedValue"
    }
  },
  {
    "object": "deal",
    "internalName": "closedate",
    "label": "Close Date",
    "hubspotType": "datetime",
    "disposition": {
      "kind": "customField",
      "key": "closed_date"
    }
  },
  {
    "object": "deal",
    "internalName": "createdate",
    "label": "Create Date",
    "hubspotType": "datetime",
    "disposition": {
      "kind": "builtin",
      "column": "opportunities.createdAt"
    }
  },
  {
    "object": "deal",
    "internalName": "dealname",
    "label": "Deal Name",
    "hubspotType": "string",
    "disposition": {
      "kind": "builtin",
      "column": "opportunities.name"
    }
  },
  {
    "object": "deal",
    "internalName": "dealtype",
    "label": "Deal Type",
    "hubspotType": "enumeration",
    "enumOptions": [
      {
        "label": "New Business",
        "value": "newbusiness"
      },
      {
        "label": "Existing Business",
        "value": "existingbusiness"
      }
    ],
    "disposition": {
      "kind": "customField",
      "key": "dealtype"
    }
  },
  {
    "object": "deal",
    "internalName": "description",
    "label": "Deal Description",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "description"
    }
  },
  {
    "object": "deal",
    "internalName": "hubspot_owner_id",
    "label": "Deal owner",
    "hubspotType": "enumeration",
    "enumOptions": [],
    "disposition": {
      "kind": "builtin",
      "column": "opportunities.ownerId"
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_all_assigned_business_unit_ids",
    "label": "Brands",
    "hubspotType": "enumeration",
    "enumOptions": [],
    "disposition": {
      "kind": "skip",
      "reason": "Multi-business-unit feature; this is a single-tenant CRM."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_allow_partial_payments",
    "label": "Allow partial payments",
    "hubspotType": "bool",
    "disposition": {
      "kind": "customField",
      "key": "allow_partial_payments"
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_allowed_payment_methods",
    "label": "Allowed payment methods",
    "hubspotType": "enumeration",
    "enumOptions": [
      {
        "label": "Credit or Debit Card",
        "value": "credit_or_debit_card"
      },
      {
        "label": "ACH",
        "value": "ach"
      },
      {
        "label": "SEPA",
        "value": "sepa"
      },
      {
        "label": "BACS",
        "value": "bacs"
      },
      {
        "label": "PADS",
        "value": "pads"
      }
    ],
    "disposition": {
      "kind": "skip",
      "reason": "No e-signature or online-payment-collection integration in this CRM."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_amount_billed",
    "label": "Amount billed",
    "hubspotType": "number",
    "disposition": {
      "kind": "builtin",
      "column": "commercial_documents.total"
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_comments",
    "label": "Comments",
    "hubspotType": "string",
    "disposition": {
      "kind": "builtin",
      "column": "commercial_documents.notes"
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_currency",
    "label": "Currency",
    "hubspotType": "string",
    "disposition": {
      "kind": "builtin",
      "column": "commercial_documents.currency"
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_due_date",
    "label": "Due date",
    "hubspotType": "datetime",
    "disposition": {
      "kind": "builtin",
      "column": "commercial_documents.dueDate"
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_enable_automated_taxes",
    "label": "Automated taxes on",
    "hubspotType": "bool",
    "disposition": {
      "kind": "skip",
      "reason": "Tax automation, not used."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_external_createdate",
    "label": "Invoice external create date/time",
    "hubspotType": "datetime",
    "disposition": {
      "kind": "skip",
      "reason": "External-accounting-system sync field; no external integration in this CRM."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_external_invoice_link",
    "label": "External Invoice link",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Redundant with External ID / PDF URL already on the document."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_external_recipient",
    "label": "External recipient",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "External-system contact sync, not used."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_invoice_billable",
    "label": "Invoice billable",
    "hubspotType": "bool",
    "disposition": {
      "kind": "skip",
      "reason": "HubSpot Commerce billing-engine internal flag, not used."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_invoice_date",
    "label": "Invoice date",
    "hubspotType": "datetime",
    "disposition": {
      "kind": "builtin",
      "column": "commercial_documents.issuedAt"
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_invoice_status",
    "label": "Invoice status",
    "hubspotType": "enumeration",
    "enumOptions": [
      {
        "label": "Draft",
        "value": "draft"
      },
      {
        "label": "Open",
        "value": "open"
      },
      {
        "label": "Paid",
        "value": "paid"
      },
      {
        "label": "Voided",
        "value": "voided"
      }
    ],
    "disposition": {
      "kind": "builtin",
      "column": "commercial_documents.status"
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_language",
    "label": "Language",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Single-language, single-timezone CRM — no locale/timezone concept per record."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_locale",
    "label": "Locale",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Single-language, single-timezone CRM — no locale/timezone concept per record."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_net_payment_term",
    "label": "net payment term",
    "hubspotType": "number",
    "disposition": {
      "kind": "customField",
      "key": "net_payment_term"
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_number",
    "label": "Number",
    "hubspotType": "string",
    "disposition": {
      "kind": "builtin",
      "column": "commercial_documents.documentNumber"
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_payment_collection_option",
    "label": "Payment Collection Option",
    "hubspotType": "enumeration",
    "enumOptions": [
      {
        "label": "PMOF",
        "value": "pmof"
      },
      {
        "label": "Request payment",
        "value": "request_payment"
      }
    ],
    "disposition": {
      "kind": "skip",
      "reason": "No e-signature or online-payment-collection integration in this CRM."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_payment_date",
    "label": "Payment date",
    "hubspotType": "datetime",
    "disposition": {
      "kind": "builtin",
      "column": "commercial_documents.paidAt"
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_purchase_order_number",
    "label": "PO number",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "purchase_order_number"
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_received_by_recipient_date",
    "label": "Received by recipient date (QuickBooks Online)",
    "hubspotType": "datetime",
    "disposition": {
      "kind": "skip",
      "reason": "Delivery-tracking timestamp, not modeled in this CRM."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_recipient_company_address",
    "label": "Recipient company street address",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Company/contact address data lives on the Account/Contact, not duplicated onto every document."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_recipient_company_address2",
    "label": "Recipient company street address 2",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Company/contact address data lives on the Account/Contact, not duplicated onto every document."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_recipient_company_city",
    "label": "Recipient company city",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Company/contact address data lives on the Account/Contact, not duplicated onto every document."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_recipient_company_country",
    "label": "Recipient company country",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Company/contact address data lives on the Account/Contact, not duplicated onto every document."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_recipient_company_country_code",
    "label": "Recipient company country code",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Company/contact address data lives on the Account/Contact, not duplicated onto every document."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_recipient_company_state",
    "label": "Recipient company state/region",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Company/contact address data lives on the Account/Contact, not duplicated onto every document."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_recipient_company_zip",
    "label": "Recipient company postal code",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Company/contact address data lives on the Account/Contact, not duplicated onto every document."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_recipient_shipping_address",
    "label": "Recipient shipping street address",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Company/contact address data lives on the Account/Contact, not duplicated onto every document."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_recipient_shipping_address2",
    "label": "Recipient shipping street address 2",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Company/contact address data lives on the Account/Contact, not duplicated onto every document."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_recipient_shipping_city",
    "label": "Recipient shipping city",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Company/contact address data lives on the Account/Contact, not duplicated onto every document."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_recipient_shipping_country",
    "label": "Recipient shipping country",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Company/contact address data lives on the Account/Contact, not duplicated onto every document."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_recipient_shipping_country_code",
    "label": "Recipient shipping country code",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Company/contact address data lives on the Account/Contact, not duplicated onto every document."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_recipient_shipping_name",
    "label": "Recipient shipping name",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Company/contact address data lives on the Account/Contact, not duplicated onto every document."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_recipient_shipping_state",
    "label": "Recipient shipping state/region",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Company/contact address data lives on the Account/Contact, not duplicated onto every document."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_recipient_shipping_zip",
    "label": "Recipient shipping postal code",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Company/contact address data lives on the Account/Contact, not duplicated onto every document."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_sender_company_address",
    "label": "Sender company address",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "The sender's own company info belongs on a template, not on every document record — no per-document sender-address surface in this CRM."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_sender_company_address2",
    "label": "Sender company address line 2",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "The sender's own company info belongs on a template, not on every document record — no per-document sender-address surface in this CRM."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_sender_company_city",
    "label": "Sender company city",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "The sender's own company info belongs on a template, not on every document record — no per-document sender-address surface in this CRM."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_sender_company_country",
    "label": "Sender company country",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "The sender's own company info belongs on a template, not on every document record — no per-document sender-address surface in this CRM."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_sender_company_domain",
    "label": "Sender company domain",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "The sender's own company info belongs on a template, not on every document record — no per-document sender-address surface in this CRM."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_sender_company_logo_url",
    "label": "Sender company logo url",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "The sender's own company info belongs on a template, not on every document record — no per-document sender-address surface in this CRM."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_sender_company_name",
    "label": "Sender company name",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "The sender's own company info belongs on a template, not on every document record — no per-document sender-address surface in this CRM."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_sender_company_state",
    "label": "Sender company state",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "The sender's own company info belongs on a template, not on every document record — no per-document sender-address surface in this CRM."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_sender_company_zip",
    "label": "Sender company zip",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "The sender's own company info belongs on a template, not on every document record — no per-document sender-address surface in this CRM."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_store_payment_method_at_checkout",
    "label": "Store payment method at checkout",
    "hubspotType": "bool",
    "disposition": {
      "kind": "skip",
      "reason": "No e-signature or online-payment-collection integration in this CRM."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_tax_id",
    "label": "Tax ID",
    "hubspotType": "enumeration",
    "enumOptions": [],
    "disposition": {
      "kind": "skip",
      "reason": "Tax-registration/compliance field; not needed at this CRM's current stage."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_timezone",
    "label": "Time zone",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Single-language, single-timezone CRM — no locale/timezone concept per record."
    }
  },
  {
    "object": "invoice",
    "internalName": "hs_title",
    "label": "Title",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "title"
    }
  },
  {
    "object": "invoice",
    "internalName": "hubspot_owner_id",
    "label": "Owner",
    "hubspotType": "enumeration",
    "enumOptions": [],
    "disposition": {
      "kind": "skip",
      "reason": "Commercial documents have no owner concept in this CRM (createdBy tracks who created the row, not a business owner)."
    }
  },
  {
    "object": "product",
    "internalName": "hs_cost_of_goods_sold",
    "label": "Unit cost",
    "hubspotType": "number",
    "disposition": {
      "kind": "customField",
      "key": "cost_of_goods_sold"
    }
  },
  {
    "object": "product",
    "internalName": "hs_pricing_model",
    "label": "Pricing model",
    "hubspotType": "enumeration",
    "enumOptions": [
      {
        "label": "Flat",
        "value": "flat"
      },
      {
        "label": "Volume-based",
        "value": "volume"
      },
      {
        "label": "Stair-step",
        "value": "stairstep"
      },
      {
        "label": "Graduated",
        "value": "graduated"
      }
    ],
    "disposition": {
      "kind": "customField",
      "key": "pricing_model"
    }
  },
  {
    "object": "product",
    "internalName": "price",
    "label": "Unit price",
    "hubspotType": "number",
    "disposition": {
      "kind": "builtin",
      "column": "products.listPrice"
    }
  },
  {
    "object": "product",
    "internalName": "recurringbillingfrequency",
    "label": "Billing frequency",
    "hubspotType": "enumeration",
    "enumOptions": [
      {
        "label": "Weekly",
        "value": "weekly"
      },
      {
        "label": "Every two weeks",
        "value": "biweekly"
      },
      {
        "label": "Monthly",
        "value": "monthly"
      },
      {
        "label": "Quarterly",
        "value": "quarterly"
      },
      {
        "label": "Semi-annually",
        "value": "per_six_months"
      },
      {
        "label": "Annually",
        "value": "annually"
      },
      {
        "label": "Every two years",
        "value": "per_two_years"
      },
      {
        "label": "Every three years",
        "value": "per_three_years"
      },
      {
        "label": "Every four years",
        "value": "per_four_years"
      },
      {
        "label": "Every five years",
        "value": "per_five_years"
      }
    ],
    "disposition": {
      "kind": "builtin",
      "column": "products.billingFrequency"
    }
  },
  {
    "object": "product",
    "internalName": "createdate",
    "label": "Create Date",
    "hubspotType": "datetime",
    "disposition": {
      "kind": "builtin",
      "column": "products.createdAt"
    }
  },
  {
    "object": "product",
    "internalName": "description",
    "label": "Product description",
    "hubspotType": "string",
    "disposition": {
      "kind": "builtin",
      "column": "products.description"
    }
  },
  {
    "object": "product",
    "internalName": "hs_images",
    "label": "Image Url",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Image asset field; no product-image display surface in this CRM yet."
    }
  },
  {
    "object": "product",
    "internalName": "hs_product_type",
    "label": "Product type",
    "hubspotType": "enumeration",
    "enumOptions": [
      {
        "label": "Inventory",
        "value": "inventory"
      },
      {
        "label": "Non-Inventory",
        "value": "non_inventory"
      },
      {
        "label": "Service",
        "value": "service"
      }
    ],
    "disposition": {
      "kind": "customField",
      "key": "product_category"
    }
  },
  {
    "object": "product",
    "internalName": "hs_sku",
    "label": "SKU",
    "hubspotType": "string",
    "disposition": {
      "kind": "builtin",
      "column": "products.sku"
    }
  },
  {
    "object": "product",
    "internalName": "hs_status",
    "label": "Status",
    "hubspotType": "enumeration",
    "enumOptions": [
      {
        "label": "Active",
        "value": "active"
      },
      {
        "label": "Inactive",
        "value": "inactive"
      }
    ],
    "disposition": {
      "kind": "builtin",
      "column": "products.active"
    }
  },
  {
    "object": "product",
    "internalName": "hs_url",
    "label": "URL",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "product_url"
    }
  },
  {
    "object": "product",
    "internalName": "hubspot_owner_id",
    "label": "Owner",
    "hubspotType": "enumeration",
    "enumOptions": [],
    "disposition": {
      "kind": "skip",
      "reason": "Products have no owner concept in this CRM (createdBy tracks who created the row, not a business owner)."
    }
  },
  {
    "object": "product",
    "internalName": "name",
    "label": "Name",
    "hubspotType": "string",
    "disposition": {
      "kind": "builtin",
      "column": "products.name"
    }
  },
  {
    "object": "product",
    "internalName": "hs_recurring_billing_period",
    "label": "Term",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Redundant with Billing frequency (products.billingFrequency); this is HubSpot's own internal billing-engine multiplier."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_approver_id",
    "label": "Approver",
    "hubspotType": "enumeration",
    "enumOptions": [],
    "disposition": {
      "kind": "skip",
      "reason": "Quote-approval workflow is a HubSpot feature not modeled in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_archived",
    "label": "Is Archived",
    "hubspotType": "bool",
    "disposition": {
      "kind": "skip",
      "reason": "HubSpot soft-delete flag; this CRM has no per-document archive state."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_buyer_billing_address",
    "label": "Buyer billing address",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Company/contact address data lives on the Account/Contact, not duplicated onto every document."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_buyer_billing_address2",
    "label": "Buyer billing street address 2",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Company/contact address data lives on the Account/Contact, not duplicated onto every document."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_buyer_billing_city",
    "label": "Buyer billing city",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Company/contact address data lives on the Account/Contact, not duplicated onto every document."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_buyer_billing_country",
    "label": "Buyer billing country",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Company/contact address data lives on the Account/Contact, not duplicated onto every document."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_buyer_billing_country_code",
    "label": "Buyer billing country code",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Company/contact address data lives on the Account/Contact, not duplicated onto every document."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_buyer_billing_state",
    "label": "Buyer billing state/region",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Company/contact address data lives on the Account/Contact, not duplicated onto every document."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_buyer_billing_state_code",
    "label": "Buyer billing state/region code",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Company/contact address data lives on the Account/Contact, not duplicated onto every document."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_buyer_billing_zip",
    "label": "Buyer billing postal code",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Company/contact address data lives on the Account/Contact, not duplicated onto every document."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_change_effective_date",
    "label": "Change effective date",
    "hubspotType": "date",
    "disposition": {
      "kind": "skip",
      "reason": "Contract-amendment feature not modeled in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_comments",
    "label": "Comments to buyer",
    "hubspotType": "string",
    "disposition": {
      "kind": "builtin",
      "column": "commercial_documents.notes"
    }
  },
  {
    "object": "quote",
    "internalName": "hs_currency",
    "label": "Currency",
    "hubspotType": "string",
    "disposition": {
      "kind": "builtin",
      "column": "commercial_documents.currency"
    }
  },
  {
    "object": "quote",
    "internalName": "hs_display_tcv_on_quote",
    "label": "Display TCV on Quote",
    "hubspotType": "bool",
    "disposition": {
      "kind": "skip",
      "reason": "Quote-template display toggle; no template engine in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_enabled_automated_taxes",
    "label": "Automated taxes enabled",
    "hubspotType": "bool",
    "disposition": {
      "kind": "skip",
      "reason": "Tax automation, not used."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_esign_enabled",
    "label": "ESign enabled",
    "hubspotType": "bool",
    "disposition": {
      "kind": "skip",
      "reason": "No e-signature or online-payment-collection integration in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_expiration_date",
    "label": "Expiration date",
    "hubspotType": "datetime",
    "disposition": {
      "kind": "builtin",
      "column": "commercial_documents.validUntil"
    }
  },
  {
    "object": "quote",
    "internalName": "hs_feedback",
    "label": "Approval feedback",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Buyer feedback on a public quote page; no public quote portal in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_language",
    "label": "Language",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Single-language, single-timezone CRM — no locale/timezone concept per record."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_locale",
    "label": "Locale",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Single-language, single-timezone CRM — no locale/timezone concept per record."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_manually_signed",
    "label": "Has been manually signed",
    "hubspotType": "bool",
    "disposition": {
      "kind": "skip",
      "reason": "No e-signature or online-payment-collection integration in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_payment_enabled",
    "label": "Payment enabled",
    "hubspotType": "bool",
    "disposition": {
      "kind": "skip",
      "reason": "No e-signature or online-payment-collection integration in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_purchase_order_number",
    "label": "PO number",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "purchase_order_number"
    }
  },
  {
    "object": "quote",
    "internalName": "hs_quote_auth_method",
    "label": "Authentication method",
    "hubspotType": "enumeration",
    "enumOptions": [
      {
        "label": "Public access",
        "value": "public_access"
      },
      {
        "label": "Password",
        "value": "password"
      }
    ],
    "disposition": {
      "kind": "skip",
      "reason": "Public quote page access control; no public portal in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_quote_auth_password",
    "label": "Authentication password",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Public quote page access control; no public portal in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_quote_number",
    "label": "Quote number",
    "hubspotType": "string",
    "disposition": {
      "kind": "builtin",
      "column": "commercial_documents.documentNumber"
    }
  },
  {
    "object": "quote",
    "internalName": "hs_quote_owner_id",
    "label": "Owner ID",
    "hubspotType": "enumeration",
    "enumOptions": [],
    "disposition": {
      "kind": "skip",
      "reason": "Commercial documents have no owner concept in this CRM (createdBy tracks who created the row, not a business owner)."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_show_countersignature_box",
    "label": "Has space for manual countersignature",
    "hubspotType": "bool",
    "disposition": {
      "kind": "skip",
      "reason": "No e-signature or online-payment-collection integration in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_show_signature_box",
    "label": "Has space for manual signature",
    "hubspotType": "bool",
    "disposition": {
      "kind": "skip",
      "reason": "No e-signature or online-payment-collection integration in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_status",
    "label": "Internal quote status",
    "hubspotType": "enumeration",
    "enumOptions": [
      {
        "label": "Draft",
        "value": "DRAFT"
      },
      {
        "label": "Pending approval",
        "value": "PENDING_APPROVAL"
      },
      {
        "label": "Rejected",
        "value": "REJECTED"
      },
      {
        "label": "Approved",
        "value": "APPROVED"
      },
      {
        "label": "Approval not needed",
        "value": "APPROVAL_NOT_NEEDED"
      },
      {
        "label": "Accepted",
        "value": "ACCEPTED"
      },
      {
        "label": "Voided",
        "value": "VOID"
      }
    ],
    "disposition": {
      "kind": "builtin",
      "column": "commercial_documents.status"
    }
  },
  {
    "object": "quote",
    "internalName": "hs_store_payment_method_at_checkout",
    "label": "Can store payment method at checkout",
    "hubspotType": "bool",
    "disposition": {
      "kind": "skip",
      "reason": "No e-signature or online-payment-collection integration in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_terms",
    "label": "Terms",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "terms"
    }
  },
  {
    "object": "quote",
    "internalName": "hs_timezone",
    "label": "Time zone",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "Single-language, single-timezone CRM — no locale/timezone concept per record."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_title",
    "label": "Title",
    "hubspotType": "string",
    "disposition": {
      "kind": "customField",
      "key": "title"
    }
  },
  {
    "object": "quote",
    "internalName": "hs_type",
    "label": "Type",
    "hubspotType": "enumeration",
    "enumOptions": [
      {
        "label": "Initial",
        "value": "INITIAL"
      },
      {
        "label": "Change",
        "value": "CHANGE"
      },
      {
        "label": "Renewal",
        "value": "RENEWAL"
      }
    ],
    "disposition": {
      "kind": "customField",
      "key": "quote_type"
    }
  },
  {
    "object": "quote",
    "internalName": "hs_uses_company_address_for_billing_address",
    "label": "Uses company address for billing address",
    "hubspotType": "bool",
    "disposition": {
      "kind": "skip",
      "reason": "Company/contact address data lives on the Account/Contact, not duplicated onto every document."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_automated_reminders_enabled",
    "label": "Automated reminders enabled",
    "hubspotType": "bool",
    "disposition": {
      "kind": "skip",
      "reason": "Payment-reminder automation, not used."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_sender_company_address",
    "label": "Sender company street address",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "The sender's own company info belongs on a template, not on every document record — no per-document sender-address surface in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_sender_company_address2",
    "label": "Sender company street address 2",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "The sender's own company info belongs on a template, not on every document record — no per-document sender-address surface in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_sender_company_city",
    "label": "Sender company city",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "The sender's own company info belongs on a template, not on every document record — no per-document sender-address surface in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_sender_company_country",
    "label": "Sender company country",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "The sender's own company info belongs on a template, not on every document record — no per-document sender-address surface in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_sender_company_domain",
    "label": "Sender company domain",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "The sender's own company info belongs on a template, not on every document record — no per-document sender-address surface in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_sender_company_image_url",
    "label": "Sender company image URL",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "The sender's own company info belongs on a template, not on every document record — no per-document sender-address surface in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_sender_company_name",
    "label": "Sender company name",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "The sender's own company info belongs on a template, not on every document record — no per-document sender-address surface in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_sender_company_state",
    "label": "Sender company state/region",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "The sender's own company info belongs on a template, not on every document record — no per-document sender-address surface in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_sender_company_zip",
    "label": "Sender company postal code",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "The sender's own company info belongs on a template, not on every document record — no per-document sender-address surface in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_sender_email",
    "label": "Sender email",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "The sender's own company info belongs on a template, not on every document record — no per-document sender-address surface in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_sender_firstname",
    "label": "Sender first name",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "The sender's own company info belongs on a template, not on every document record — no per-document sender-address surface in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_sender_image_url",
    "label": "Sender image URL",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "The sender's own company info belongs on a template, not on every document record — no per-document sender-address surface in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_sender_jobtitle",
    "label": "Sender job title",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "The sender's own company info belongs on a template, not on every document record — no per-document sender-address surface in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_sender_lastname",
    "label": "Sender last name",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "The sender's own company info belongs on a template, not on every document record — no per-document sender-address surface in this CRM."
    }
  },
  {
    "object": "quote",
    "internalName": "hs_sender_phone",
    "label": "Sender phone number",
    "hubspotType": "string",
    "disposition": {
      "kind": "skip",
      "reason": "The sender's own company info belongs on a template, not on every document record — no per-document sender-address surface in this CRM."
    }
  }
];

export const DEF_SPECS: DefSpec[] = [
  {
    "key": "about_us",
    "label": "About us",
    "fieldType": "text",
    "entityTypes": [
      "account"
    ]
  },
  {
    "key": "address",
    "label": "Address",
    "fieldType": "text",
    "entityTypes": [
      "contact",
      "account"
    ]
  },
  {
    "key": "address2",
    "label": "Address line 2",
    "fieldType": "text",
    "entityTypes": [
      "account"
    ]
  },
  {
    "key": "allow_partial_payments",
    "label": "Allow partial payments",
    "fieldType": "checkbox",
    "entityTypes": [
      "document"
    ]
  },
  {
    "key": "annual_revenue",
    "label": "Annual revenue (£)",
    "fieldType": "number",
    "entityTypes": [
      "lead",
      "contact",
      "account"
    ]
  },
  {
    "key": "city",
    "label": "City",
    "fieldType": "text",
    "entityTypes": [
      "lead",
      "account",
      "contact"
    ]
  },
  {
    "key": "closed_date",
    "label": "Closed date",
    "fieldType": "date",
    "entityTypes": [
      "opportunity"
    ]
  },
  {
    "key": "closed_lost_reason",
    "label": "Closed lost reason",
    "fieldType": "text",
    "entityTypes": [
      "opportunity"
    ]
  },
  {
    "key": "closed_won_reason",
    "label": "Closed won reason",
    "fieldType": "text",
    "entityTypes": [
      "opportunity"
    ]
  },
  {
    "key": "cost_of_goods_sold",
    "label": "Cost of goods sold",
    "fieldType": "number",
    "entityTypes": [
      "product"
    ]
  },
  {
    "key": "country",
    "label": "Country",
    "fieldType": "text",
    "entityTypes": [
      "lead",
      "account",
      "contact"
    ]
  },
  {
    "key": "dealtype",
    "label": "Deal type",
    "fieldType": "select",
    "entityTypes": [
      "opportunity"
    ],
    "options": [
      {
        "label": "New Business",
        "value": "newbusiness"
      },
      {
        "label": "Existing Business",
        "value": "existingbusiness"
      }
    ]
  },
  {
    "key": "description",
    "label": "Description",
    "fieldType": "text",
    "entityTypes": [
      "account",
      "opportunity"
    ]
  },
  {
    "key": "employees",
    "label": "Employees",
    "fieldType": "text",
    "entityTypes": [
      "account"
    ]
  },
  {
    "key": "founded_year",
    "label": "Founded year",
    "fieldType": "text",
    "entityTypes": [
      "account"
    ]
  },
  {
    "key": "industry",
    "label": "Industry",
    "fieldType": "text",
    "entityTypes": [
      "lead",
      "contact",
      "account"
    ]
  },
  {
    "key": "is_public",
    "label": "Is public",
    "fieldType": "checkbox",
    "entityTypes": [
      "account"
    ]
  },
  {
    "key": "job_function",
    "label": "Job function",
    "fieldType": "text",
    "entityTypes": [
      "contact"
    ]
  },
  {
    "key": "job_title",
    "label": "Job title",
    "fieldType": "text",
    "entityTypes": [
      "lead",
      "contact"
    ]
  },
  {
    "key": "last_name",
    "label": "Last name",
    "fieldType": "text",
    "entityTypes": [
      "lead",
      "contact"
    ]
  },
  {
    "key": "linkedin",
    "label": "LinkedIn",
    "fieldType": "text",
    "entityTypes": [
      "lead",
      "contact"
    ]
  },
  {
    "key": "linkedin_company_page",
    "label": "LinkedIn company page",
    "fieldType": "text",
    "entityTypes": [
      "account"
    ]
  },
  {
    "key": "mobile",
    "label": "Mobile",
    "fieldType": "text",
    "entityTypes": [
      "lead",
      "contact"
    ]
  },
  {
    "key": "net_payment_term",
    "label": "Net payment term (days)",
    "fieldType": "number",
    "entityTypes": [
      "document"
    ]
  },
  {
    "key": "phone",
    "label": "Phone",
    "fieldType": "text",
    "entityTypes": [
      "lead",
      "contact",
      "account"
    ]
  },
  {
    "key": "pricing_model",
    "label": "Pricing model",
    "fieldType": "select",
    "entityTypes": [
      "product"
    ],
    "options": [
      {
        "label": "Flat",
        "value": "flat"
      },
      {
        "label": "Volume-based",
        "value": "volume"
      },
      {
        "label": "Stair-step",
        "value": "stairstep"
      },
      {
        "label": "Graduated",
        "value": "graduated"
      }
    ]
  },
  {
    "key": "product_category",
    "label": "Product category",
    "fieldType": "select",
    "entityTypes": [
      "product"
    ],
    "options": [
      {
        "label": "Inventory",
        "value": "inventory"
      },
      {
        "label": "Non-Inventory",
        "value": "non_inventory"
      },
      {
        "label": "Service",
        "value": "service"
      }
    ]
  },
  {
    "key": "product_url",
    "label": "Product URL",
    "fieldType": "text",
    "entityTypes": [
      "product"
    ]
  },
  {
    "key": "purchase_order_number",
    "label": "Purchase order number",
    "fieldType": "text",
    "entityTypes": [
      "document"
    ]
  },
  {
    "key": "quote_type",
    "label": "Quote type",
    "fieldType": "select",
    "entityTypes": [
      "document"
    ],
    "options": [
      {
        "label": "Initial",
        "value": "INITIAL"
      },
      {
        "label": "Change",
        "value": "CHANGE"
      },
      {
        "label": "Renewal",
        "value": "RENEWAL"
      }
    ]
  },
  {
    "key": "salutation",
    "label": "Salutation",
    "fieldType": "text",
    "entityTypes": [
      "contact"
    ]
  },
  {
    "key": "seniority",
    "label": "Seniority",
    "fieldType": "text",
    "entityTypes": [
      "contact"
    ]
  },
  {
    "key": "start_date",
    "label": "Start date",
    "fieldType": "text",
    "entityTypes": [
      "contact"
    ]
  },
  {
    "key": "state",
    "label": "State",
    "fieldType": "text",
    "entityTypes": [
      "lead",
      "account"
    ]
  },
  {
    "key": "terms",
    "label": "Terms",
    "fieldType": "text",
    "entityTypes": [
      "document"
    ]
  },
  {
    "key": "timezone",
    "label": "Time zone",
    "fieldType": "text",
    "entityTypes": [
      "account"
    ]
  },
  {
    "key": "title",
    "label": "Title",
    "fieldType": "text",
    "entityTypes": [
      "document"
    ]
  },
  {
    "key": "total_money_raised",
    "label": "Total money raised",
    "fieldType": "text",
    "entityTypes": [
      "account"
    ]
  },
  {
    "key": "twitterhandle",
    "label": "Twitter handle",
    "fieldType": "text",
    "entityTypes": [
      "contact",
      "account"
    ]
  },
  {
    "key": "type",
    "label": "Company type",
    "fieldType": "select",
    "entityTypes": [
      "account"
    ],
    "options": [
      {
        "label": "Prospect",
        "value": "PROSPECT"
      },
      {
        "label": "Partner",
        "value": "PARTNER"
      },
      {
        "label": "Reseller",
        "value": "RESELLER"
      },
      {
        "label": "Vendor",
        "value": "VENDOR"
      },
      {
        "label": "Other",
        "value": "OTHER"
      }
    ]
  },
  {
    "key": "website",
    "label": "Website",
    "fieldType": "text",
    "entityTypes": [
      "lead",
      "contact",
      "account"
    ]
  },
  {
    "key": "work_email",
    "label": "Work email",
    "fieldType": "text",
    "entityTypes": [
      "contact"
    ]
  },
  {
    "key": "zip_postal_code",
    "label": "ZIP/postal code",
    "fieldType": "text",
    "entityTypes": [
      "lead",
      "account",
      "contact"
    ]
  }
];

export const UNMAPPED_OBJECTS: { object: string; reason: string }[] = [
  {
    "object": "call",
    "reason": "Activities live in interactions (calls/meetings/notes), not a custom-field object."
  },
  {
    "object": "meeting",
    "reason": "Activities live in interactions (calls/meetings/notes), not a custom-field object."
  },
  {
    "object": "ticket",
    "reason": "No support/ticketing object exists in this CRM."
  },
  {
    "object": "order",
    "reason": "No order object exists; commerce is modeled as Quote → Invoice → Receipt (commercial_documents)."
  },
  {
    "object": "payment",
    "reason": "No payment object exists; commercial_documents tracks paidAt/total only, not individual payments."
  },
  {
    "object": "subscription",
    "reason": "No subscription object exists; recurring terms live on line_items (termMonths)."
  },
  {
    "object": "line-item",
    "reason": "line_items is a typed child table of a document, not a custom-field-capable object."
  },
  {
    "object": "cart",
    "reason": "No cart/checkout object exists in this CRM."
  },
  {
    "object": "contract",
    "reason": "No contract object exists; MSAs (msas table) are the closest concept and aren't custom-field-capable either."
  },
  {
    "object": "credit-memo",
    "reason": "No credit-memo object exists."
  },
  {
    "object": "marketing-email",
    "reason": "No marketing-email object exists; outbound sequencing lives in lemlist, not this CRM."
  },
  {
    "object": "marketing-event",
    "reason": "No marketing-event object exists."
  },
  {
    "object": "segment-list",
    "reason": "No list/segment object exists in this CRM."
  },
  {
    "object": "workflow",
    "reason": "No workflow/automation object exists in this CRM."
  }
];

/** Look up how a HubSpot property maps into this CRM. */
export function crmTargetForHubspotField(object: HubSpotObject, internalName: string): HubSpotFieldMapping | undefined {
  return FIELD_MAPPINGS.find((m) => m.object === object && m.internalName === internalName);
}

/** Reverse lookup: every HubSpot property that feeds a given CRM target — a builtin column path
 *  (e.g. "accounts.domain") or a custom-field key (e.g. "industry"). */
export function hubspotFieldsForCrmTarget(target: string): HubSpotFieldMapping[] {
  return FIELD_MAPPINGS.filter(
    (m) =>
      (m.disposition.kind === "builtin" && m.disposition.column === target) ||
      (m.disposition.kind === "customField" && m.disposition.key === target)
  );
}
