// Backer locations: countries (ISO 3166-1 alpha-2) and, for the countries where
// platforms usually ask for it, states/provinces. Coordinates are approximate
// centres, used only to place map markers. Backers' exact addresses are never
// collected.

// [code, name, lat, lng]
const COUNTRY_ROWS = [
  ["US", "United States", 39.8, -98.6], ["CA", "Canada", 56.1, -106.3], ["GB", "United Kingdom", 54.0, -2.5],
  ["AU", "Australia", -25.3, 133.8], ["NZ", "New Zealand", -41.0, 174.0], ["IE", "Ireland", 53.4, -8.2],
  ["AF", "Afghanistan", 33.9, 67.7], ["AL", "Albania", 41.2, 20.2], ["DZ", "Algeria", 28.0, 1.7],
  ["AD", "Andorra", 42.5, 1.5], ["AO", "Angola", -11.2, 17.9], ["AG", "Antigua and Barbuda", 17.1, -61.8],
  ["AR", "Argentina", -38.4, -63.6], ["AM", "Armenia", 40.1, 45.0], ["AT", "Austria", 47.5, 14.6],
  ["AZ", "Azerbaijan", 40.1, 47.6], ["BS", "Bahamas", 25.0, -77.4], ["BH", "Bahrain", 26.0, 50.6],
  ["BD", "Bangladesh", 23.7, 90.4], ["BB", "Barbados", 13.2, -59.5], ["BY", "Belarus", 53.7, 28.0],
  ["BE", "Belgium", 50.5, 4.5], ["BZ", "Belize", 17.2, -88.5], ["BJ", "Benin", 9.3, 2.3],
  ["BT", "Bhutan", 27.5, 90.4], ["BO", "Bolivia", -16.3, -63.6], ["BA", "Bosnia and Herzegovina", 43.9, 17.7],
  ["BW", "Botswana", -22.3, 24.7], ["BR", "Brazil", -14.2, -51.9], ["BN", "Brunei", 4.5, 114.7],
  ["BG", "Bulgaria", 42.7, 25.5], ["BF", "Burkina Faso", 12.2, -1.6], ["BI", "Burundi", -3.4, 29.9],
  ["CV", "Cabo Verde", 16.0, -24.0], ["KH", "Cambodia", 12.6, 105.0], ["CM", "Cameroon", 7.4, 12.4],
  ["CF", "Central African Republic", 6.6, 20.9], ["TD", "Chad", 15.5, 18.7], ["CL", "Chile", -35.7, -71.5],
  ["CN", "China", 35.9, 104.2], ["CO", "Colombia", 4.6, -74.3], ["KM", "Comoros", -11.9, 43.9],
  ["CG", "Congo", -0.2, 15.8], ["CD", "Congo (DRC)", -4.0, 21.8], ["CR", "Costa Rica", 9.7, -83.8],
  ["CI", "Côte d'Ivoire", 7.5, -5.5], ["HR", "Croatia", 45.1, 15.2], ["CU", "Cuba", 21.5, -77.8],
  ["CY", "Cyprus", 35.1, 33.4], ["CZ", "Czechia", 49.8, 15.5], ["DK", "Denmark", 56.3, 9.5],
  ["DJ", "Djibouti", 11.8, 42.6], ["DM", "Dominica", 15.4, -61.4], ["DO", "Dominican Republic", 18.7, -70.2],
  ["EC", "Ecuador", -1.8, -78.2], ["EG", "Egypt", 26.8, 30.8], ["SV", "El Salvador", 13.8, -88.9],
  ["GQ", "Equatorial Guinea", 1.7, 10.3], ["ER", "Eritrea", 15.2, 39.8], ["EE", "Estonia", 58.6, 25.0],
  ["SZ", "Eswatini", -26.5, 31.5], ["ET", "Ethiopia", 9.1, 40.5], ["FJ", "Fiji", -17.7, 178.1],
  ["FI", "Finland", 61.9, 25.7], ["FR", "France", 46.2, 2.2], ["GA", "Gabon", -0.8, 11.6],
  ["GM", "Gambia", 13.4, -15.3], ["GE", "Georgia", 42.3, 43.4], ["DE", "Germany", 51.2, 10.5],
  ["GH", "Ghana", 7.9, -1.0], ["GR", "Greece", 39.1, 21.8], ["GD", "Grenada", 12.1, -61.7],
  ["GT", "Guatemala", 15.8, -90.2], ["GN", "Guinea", 9.9, -9.7], ["GW", "Guinea-Bissau", 11.8, -15.2],
  ["GY", "Guyana", 4.9, -58.9], ["HT", "Haiti", 19.0, -72.3], ["HN", "Honduras", 15.2, -86.2],
  ["HK", "Hong Kong", 22.3, 114.2], ["HU", "Hungary", 47.2, 19.5], ["IS", "Iceland", 64.9, -19.0],
  ["IN", "India", 20.6, 79.0], ["ID", "Indonesia", -0.8, 113.9], ["IR", "Iran", 32.4, 53.7],
  ["IQ", "Iraq", 33.2, 43.7], ["IL", "Israel", 31.0, 34.9], ["IT", "Italy", 41.9, 12.6],
  ["JM", "Jamaica", 18.1, -77.3], ["JP", "Japan", 36.2, 138.3], ["JO", "Jordan", 30.6, 36.2],
  ["KZ", "Kazakhstan", 48.0, 66.9], ["KE", "Kenya", -0.0, 37.9], ["KI", "Kiribati", 1.9, -157.4],
  ["KW", "Kuwait", 29.3, 47.5], ["KG", "Kyrgyzstan", 41.2, 74.8], ["LA", "Laos", 19.9, 102.5],
  ["LV", "Latvia", 56.9, 24.6], ["LB", "Lebanon", 33.9, 35.9], ["LS", "Lesotho", -29.6, 28.2],
  ["LR", "Liberia", 6.4, -9.4], ["LY", "Libya", 26.3, 17.2], ["LI", "Liechtenstein", 47.2, 9.6],
  ["LT", "Lithuania", 55.2, 23.9], ["LU", "Luxembourg", 49.8, 6.1], ["MO", "Macao", 22.2, 113.5],
  ["MG", "Madagascar", -18.8, 46.9], ["MW", "Malawi", -13.3, 34.3], ["MY", "Malaysia", 4.2, 102.0],
  ["MV", "Maldives", 3.2, 73.2], ["ML", "Mali", 17.6, -4.0], ["MT", "Malta", 35.9, 14.4],
  ["MH", "Marshall Islands", 7.1, 171.2], ["MR", "Mauritania", 21.0, -10.9], ["MU", "Mauritius", -20.3, 57.6],
  ["MX", "Mexico", 23.6, -102.6], ["FM", "Micronesia", 7.4, 150.6], ["MD", "Moldova", 47.4, 28.4],
  ["MC", "Monaco", 43.7, 7.4], ["MN", "Mongolia", 46.9, 103.8], ["ME", "Montenegro", 42.7, 19.4],
  ["MA", "Morocco", 31.8, -7.1], ["MZ", "Mozambique", -18.7, 35.5], ["MM", "Myanmar", 21.9, 96.0],
  ["NA", "Namibia", -22.9, 18.5], ["NR", "Nauru", -0.5, 166.9], ["NP", "Nepal", 28.4, 84.1],
  ["NL", "Netherlands", 52.1, 5.3], ["NI", "Nicaragua", 12.9, -85.2], ["NE", "Niger", 17.6, 8.1],
  ["NG", "Nigeria", 9.1, 8.7], ["KP", "North Korea", 40.3, 127.5], ["MK", "North Macedonia", 41.6, 21.7],
  ["NO", "Norway", 60.5, 8.5], ["OM", "Oman", 21.5, 55.9], ["PK", "Pakistan", 30.4, 69.3],
  ["PW", "Palau", 7.5, 134.6], ["PS", "Palestine", 31.9, 35.2], ["PA", "Panama", 8.5, -80.8],
  ["PG", "Papua New Guinea", -6.3, 143.9], ["PY", "Paraguay", -23.4, -58.4], ["PE", "Peru", -9.2, -75.0],
  ["PH", "Philippines", 12.9, 121.8], ["PL", "Poland", 51.9, 19.1], ["PT", "Portugal", 39.4, -8.2],
  ["PR", "Puerto Rico", 18.2, -66.6], ["QA", "Qatar", 25.4, 51.2], ["RO", "Romania", 45.9, 25.0],
  ["RU", "Russia", 61.5, 105.3], ["RW", "Rwanda", -1.9, 29.9], ["KN", "Saint Kitts and Nevis", 17.4, -62.8],
  ["LC", "Saint Lucia", 13.9, -61.0], ["VC", "Saint Vincent and the Grenadines", 13.3, -61.2], ["WS", "Samoa", -13.8, -172.1],
  ["SM", "San Marino", 43.9, 12.5], ["ST", "São Tomé and Príncipe", 0.2, 6.6], ["SA", "Saudi Arabia", 23.9, 45.1],
  ["SN", "Senegal", 14.5, -14.5], ["RS", "Serbia", 44.0, 21.0], ["SC", "Seychelles", -4.7, 55.5],
  ["SL", "Sierra Leone", 8.5, -11.8], ["SG", "Singapore", 1.35, 103.8], ["SK", "Slovakia", 48.7, 19.7],
  ["SI", "Slovenia", 46.2, 15.0], ["SB", "Solomon Islands", -9.6, 160.2], ["SO", "Somalia", 5.2, 46.2],
  ["ZA", "South Africa", -30.6, 22.9], ["KR", "South Korea", 35.9, 127.8], ["SS", "South Sudan", 6.9, 31.3],
  ["ES", "Spain", 40.5, -3.7], ["LK", "Sri Lanka", 7.9, 80.8], ["SD", "Sudan", 12.9, 30.2],
  ["SR", "Suriname", 3.9, -56.0], ["SE", "Sweden", 60.1, 18.6], ["CH", "Switzerland", 46.8, 8.2],
  ["SY", "Syria", 34.8, 39.0], ["TW", "Taiwan", 23.7, 121.0], ["TJ", "Tajikistan", 38.9, 71.3],
  ["TZ", "Tanzania", -6.4, 34.9], ["TH", "Thailand", 15.9, 100.99], ["TL", "Timor-Leste", -8.9, 125.7],
  ["TG", "Togo", 8.6, 0.8], ["TO", "Tonga", -21.2, -175.2], ["TT", "Trinidad and Tobago", 10.7, -61.2],
  ["TN", "Tunisia", 33.9, 9.5], ["TR", "Türkiye", 39.0, 35.2], ["TM", "Turkmenistan", 38.97, 59.6],
  ["TV", "Tuvalu", -7.1, 177.6], ["UG", "Uganda", 1.4, 32.3], ["UA", "Ukraine", 48.4, 31.2],
  ["AE", "United Arab Emirates", 23.4, 53.8], ["UY", "Uruguay", -32.5, -55.8], ["UZ", "Uzbekistan", 41.4, 64.6],
  ["VU", "Vanuatu", -15.4, 166.96], ["VA", "Vatican City", 41.9, 12.45], ["VE", "Venezuela", 6.4, -66.6],
  ["VN", "Vietnam", 14.1, 108.3], ["YE", "Yemen", 15.6, 48.5], ["ZM", "Zambia", -13.1, 27.8],
  ["ZW", "Zimbabwe", -19.0, 29.2],
];

// [code, name, lat, lng] per country
const REGION_ROWS = {
  US: [
    ["AL", "Alabama", 32.8, -86.8], ["AK", "Alaska", 64.0, -152.0], ["AZ", "Arizona", 34.3, -111.7],
    ["AR", "Arkansas", 34.9, -92.4], ["CA", "California", 37.2, -119.5], ["CO", "Colorado", 39.0, -105.5],
    ["CT", "Connecticut", 41.6, -72.7], ["DE", "Delaware", 39.0, -75.5], ["DC", "District of Columbia", 38.9, -77.0],
    ["FL", "Florida", 28.6, -82.4], ["GA", "Georgia", 32.7, -83.4], ["HI", "Hawaii", 20.8, -156.3],
    ["ID", "Idaho", 44.4, -114.6], ["IL", "Illinois", 40.0, -89.2], ["IN", "Indiana", 39.9, -86.3],
    ["IA", "Iowa", 42.1, -93.5], ["KS", "Kansas", 38.5, -98.4], ["KY", "Kentucky", 37.5, -85.3],
    ["LA", "Louisiana", 31.1, -92.0], ["ME", "Maine", 45.4, -69.2], ["MD", "Maryland", 39.0, -76.8],
    ["MA", "Massachusetts", 42.3, -71.8], ["MI", "Michigan", 44.3, -85.4], ["MN", "Minnesota", 46.3, -94.3],
    ["MS", "Mississippi", 32.7, -89.7], ["MO", "Missouri", 38.4, -92.5], ["MT", "Montana", 47.0, -109.6],
    ["NE", "Nebraska", 41.5, -99.8], ["NV", "Nevada", 39.3, -116.6], ["NH", "New Hampshire", 43.7, -71.6],
    ["NJ", "New Jersey", 40.2, -74.7], ["NM", "New Mexico", 34.4, -106.1], ["NY", "New York", 42.9, -75.5],
    ["NC", "North Carolina", 35.6, -79.4], ["ND", "North Dakota", 47.5, -100.5], ["OH", "Ohio", 40.3, -82.8],
    ["OK", "Oklahoma", 35.6, -97.5], ["OR", "Oregon", 43.9, -120.6], ["PA", "Pennsylvania", 40.9, -77.8],
    ["RI", "Rhode Island", 41.7, -71.5], ["SC", "South Carolina", 33.9, -80.9], ["SD", "South Dakota", 44.4, -100.2],
    ["TN", "Tennessee", 35.9, -86.4], ["TX", "Texas", 31.5, -99.3], ["UT", "Utah", 39.3, -111.7],
    ["VT", "Vermont", 44.1, -72.7], ["VA", "Virginia", 37.5, -78.9], ["WA", "Washington", 47.4, -120.5],
    ["WV", "West Virginia", 38.6, -80.6], ["WI", "Wisconsin", 44.6, -89.9], ["WY", "Wyoming", 43.0, -107.6],
  ],
  CA: [
    ["AB", "Alberta", 54.5, -114.5], ["BC", "British Columbia", 53.7, -125.0], ["MB", "Manitoba", 54.9, -97.4],
    ["NB", "New Brunswick", 46.6, -66.5], ["NL", "Newfoundland and Labrador", 50.5, -57.7], ["NS", "Nova Scotia", 45.0, -63.0],
    ["NT", "Northwest Territories", 64.8, -119.2], ["NU", "Nunavut", 66.0, -95.0], ["ON", "Ontario", 46.5, -80.5],
    ["PE", "Prince Edward Island", 46.4, -63.2], ["QC", "Quebec", 49.0, -72.0], ["SK", "Saskatchewan", 53.0, -106.0],
    ["YT", "Yukon", 63.6, -135.8],
  ],
  AU: [
    ["ACT", "Australian Capital Territory", -35.5, 149.0], ["NSW", "New South Wales", -32.2, 147.0], ["NT", "Northern Territory", -19.5, 133.4],
    ["QLD", "Queensland", -22.6, 144.1], ["SA", "South Australia", -30.0, 135.8], ["TAS", "Tasmania", -42.0, 146.6],
    ["VIC", "Victoria", -36.9, 144.3], ["WA", "Western Australia", -25.6, 121.9],
  ],
};

export const COUNTRIES = Object.fromEntries(COUNTRY_ROWS.map(([code, name, lat, lng]) => [code, { name, lat, lng }]));
export const REGIONS = Object.fromEntries(Object.entries(REGION_ROWS).map(([cc, rows]) =>
  [cc, Object.fromEntries(rows.map(([code, name, lat, lng]) => [code, { name, lat, lng }]))]));

// Lists for the pledge form: countries sorted by name (the first few pinned on top).
const PINNED = ["US", "CA", "GB", "AU"];
export const COUNTRY_OPTIONS = [
  ...PINNED.map((c) => ({ code: c, name: COUNTRIES[c].name })),
  ...COUNTRY_ROWS.filter(([c]) => !PINNED.includes(c)).map(([code, name]) => ({ code, name })).sort((a, b) => a.name.localeCompare(b.name)),
];
export const REGION_OPTIONS = Object.fromEntries(Object.entries(REGION_ROWS).map(([cc, rows]) => [cc, rows.map(([code, name]) => ({ code, name }))]));

// Validate what a backer entered. Country is required. In countries with a list
// the state must come from it; elsewhere it's optional free text.
export function normalizeLocation(countryIn, regionIn) {
  const country = String(countryIn || "").trim().toUpperCase();
  if (!COUNTRIES[country]) return { error: "Choose your country." };
  const raw = String(regionIn || "").trim();
  const list = REGIONS[country];
  if (list) {
    const code = raw.toUpperCase();
    if (!list[code]) return { error: `Choose your ${country === "CA" ? "province or territory" : "state"}.` };
    return { country, region: code };
  }
  return { country, region: raw.slice(0, 60) || null };
}

// Display names and map position for a stored location.
export function describeLocation(country, region) {
  const c = COUNTRIES[country];
  if (!c) return { countryName: null, regionName: region || null, lat: null, lng: null };
  const r = REGIONS[country]?.[region];
  return {
    countryName: c.name,
    regionName: r ? r.name : region || null,
    lat: r ? r.lat : c.lat,
    lng: r ? r.lng : c.lng,
    precise: Boolean(r),
  };
}
