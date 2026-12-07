export interface CountryLocationEntry {
  code: string;
  name: string;
  states: string[];
}

export const COUNTRIES_AND_STATES: CountryLocationEntry[] = [
  {
    code: 'IN',
    name: 'India',
    states: [
      'Andhra Pradesh',
      'Arunachal Pradesh',
      'Assam',
      'Bihar',
      'Chhattisgarh',
      'Delhi',
      'Goa',
      'Gujarat',
      'Haryana',
      'Himachal Pradesh',
      'Jammu and Kashmir',
      'Jharkhand',
      'Karnataka',
      'Kerala',
      'Ladakh',
      'Madhya Pradesh',
      'Maharashtra',
      'Manipur',
      'Meghalaya',
      'Mizoram',
      'Nagaland',
      'Odisha',
      'Puducherry',
      'Punjab',
      'Rajasthan',
      'Sikkim',
      'Tamil Nadu',
      'Telangana',
      'Tripura',
      'Uttar Pradesh',
      'Uttarakhand',
      'West Bengal',
      'Chandigarh',
      'Andaman and Nicobar Islands',
      'Dadra and Nagar Haveli and Daman and Diu',
      'Lakshadweep',
    ],
  },
  {
    code: 'US',
    name: 'United States',
    states: [
      'Alabama',
      'Alaska',
      'Arizona',
      'Arkansas',
      'California',
      'Colorado',
      'Connecticut',
      'Delaware',
      'District of Columbia',
      'Florida',
      'Georgia',
      'Hawaii',
      'Idaho',
      'Illinois',
      'Indiana',
      'Iowa',
      'Kansas',
      'Kentucky',
      'Louisiana',
      'Maine',
      'Maryland',
      'Massachusetts',
      'Michigan',
      'Minnesota',
      'Mississippi',
      'Missouri',
      'Montana',
      'Nebraska',
      'Nevada',
      'New Hampshire',
      'New Jersey',
      'New Mexico',
      'New York',
      'North Carolina',
      'North Dakota',
      'Ohio',
      'Oklahoma',
      'Oregon',
      'Pennsylvania',
      'Rhode Island',
      'South Carolina',
      'South Dakota',
      'Tennessee',
      'Texas',
      'Utah',
      'Vermont',
      'Virginia',
      'Washington',
      'West Virginia',
      'Wisconsin',
      'Wyoming',
    ],
  },
  {
    code: 'GB',
    name: 'United Kingdom',
    states: ['England', 'Scotland', 'Wales', 'Northern Ireland', 'Greater London'],
  },
  {
    code: 'CA',
    name: 'Canada',
    states: [
      'Alberta',
      'British Columbia',
      'Manitoba',
      'New Brunswick',
      'Newfoundland and Labrador',
      'Northwest Territories',
      'Nova Scotia',
      'Nunavut',
      'Ontario',
      'Prince Edward Island',
      'Quebec',
      'Saskatchewan',
      'Yukon',
    ],
  },
  {
    code: 'AU',
    name: 'Australia',
    states: [
      'Australian Capital Territory',
      'New South Wales',
      'Northern Territory',
      'Queensland',
      'South Australia',
      'Tasmania',
      'Victoria',
      'Western Australia',
    ],
  },
  {
    code: 'AE',
    name: 'United Arab Emirates',
    states: [
      'Abu Dhabi',
      'Ajman',
      'Dubai',
      'Fujairah',
      'Ras Al Khaimah',
      'Sharjah',
      'Umm Al Quwain',
    ],
  },
  {
    code: 'SG',
    name: 'Singapore',
    states: ['Central Region', 'East Region', 'North Region', 'North-East Region', 'West Region'],
  },
  {
    code: 'DE',
    name: 'Germany',
    states: [
      'Baden-Württemberg',
      'Bavaria',
      'Berlin',
      'Brandenburg',
      'Bremen',
      'Hamburg',
      'Hesse',
      'Lower Saxony',
      'Mecklenburg-Vorpommern',
      'North Rhine-Westphalia',
      'Rhineland-Palatinate',
      'Saarland',
      'Saxony',
      'Saxony-Anhalt',
      'Schleswig-Holstein',
      'Thuringia',
    ],
  },
  {
    code: 'FR',
    name: 'France',
    states: [
      'Auvergne-Rhône-Alpes',
      'Bourgogne-Franche-Comté',
      'Brittany',
      'Centre-Val de Loire',
      'Grand Est',
      'Hauts-de-France',
      'Île-de-France',
      'Normandy',
      'Nouvelle-Aquitaine',
      'Occitanie',
      'Pays de la Loire',
      "Provence-Alpes-Côte d'Azur",
    ],
  },
  {
    code: 'JP',
    name: 'Japan',
    states: [
      'Aichi',
      'Chiba',
      'Fukuoka',
      'Hokkaido',
      'Hyogo',
      'Kanagawa',
      'Kyoto',
      'Osaka',
      'Saitama',
      'Tokyo',
    ],
  },
  {
    code: 'KR',
    name: 'South Korea',
    states: ['Busan', 'Daegu', 'Daejeon', 'Gwangju', 'Gyeonggi-do', 'Incheon', 'Jeju', 'Seoul'],
  },
  {
    code: 'NL',
    name: 'Netherlands',
    states: [
      'Drenthe',
      'Flevoland',
      'Friesland',
      'Gelderland',
      'Groningen',
      'Limburg',
      'North Brabant',
      'North Holland',
      'Overijssel',
      'South Holland',
      'Utrecht',
      'Zeeland',
    ],
  },
  {
    code: 'SE',
    name: 'Sweden',
    states: ['Skåne', 'Stockholm', 'Uppsala', 'Västra Götaland', 'Östergötland'],
  },
  {
    code: 'CH',
    name: 'Switzerland',
    states: ['Basel-Stadt', 'Bern', 'Geneva', 'Ticino', 'Vaud', 'Zug', 'Zurich'],
  },
  {
    code: 'ES',
    name: 'Spain',
    states: ['Andalusia', 'Basque Country', 'Catalonia', 'Galicia', 'Madrid', 'Valencia'],
  },
  {
    code: 'IT',
    name: 'Italy',
    states: ['Campania', 'Emilia-Romagna', 'Lazio', 'Lombardy', 'Piedmont', 'Sicily', 'Tuscany', 'Veneto'],
  },
  {
    code: 'BR',
    name: 'Brazil',
    states: [
      'Bahia',
      'Ceará',
      'Federal District',
      'Minas Gerais',
      'Paraná',
      'Pernambuco',
      'Rio de Janeiro',
      'Rio Grande do Sul',
      'Santa Catarina',
      'São Paulo',
    ],
  },
  {
    code: 'MX',
    name: 'Mexico',
    states: ['Baja California', 'Guanajuato', 'Jalisco', 'Mexico City', 'Nuevo León', 'Puebla', 'Querétaro', 'Yucatán'],
  },
  {
    code: 'ID',
    name: 'Indonesia',
    states: ['Bali', 'Banten', 'Central Java', 'East Java', 'Jakarta', 'West Java', 'Yogyakarta'],
  },
  {
    code: 'MY',
    name: 'Malaysia',
    states: ['Johor', 'Kuala Lumpur', 'Penang', 'Sabah', 'Sarawak', 'Selangor'],
  },
  {
    code: 'PH',
    name: 'Philippines',
    states: ['Calabarzon', 'Central Luzon', 'Cebu', 'Davao del Sur', 'Metro Manila'],
  },
  {
    code: 'TH',
    name: 'Thailand',
    states: ['Bangkok', 'Chiang Mai', 'Chonburi', 'Nonthaburi', 'Phuket'],
  },
  {
    code: 'VN',
    name: 'Vietnam',
    states: ['Can Tho', 'Da Nang', 'Hai Phong', 'Hanoi', 'Ho Chi Minh City'],
  },
  {
    code: 'BD',
    name: 'Bangladesh',
    states: ['Chattogram', 'Dhaka', 'Khulna', 'Rajshahi', 'Sylhet'],
  },
  {
    code: 'PK',
    name: 'Pakistan',
    states: ['Balochistan', 'Islamabad Capital Territory', 'Khyber Pakhtunkhwa', 'Punjab', 'Sindh'],
  },
  {
    code: 'NP',
    name: 'Nepal',
    states: ['Bagmati', 'Gandaki', 'Karnali', 'Koshi', 'Lumbini', 'Madhesh', 'Sudurpashchim'],
  },
  {
    code: 'LK',
    name: 'Sri Lanka',
    states: ['Central', 'Eastern', 'North Western', 'Northern', 'Southern', 'Western'],
  },
  {
    code: 'NG',
    name: 'Nigeria',
    states: ['Abuja (FCT)', 'Kano', 'Lagos', 'Ogun', 'Oyo', 'Rivers'],
  },
  {
    code: 'KE',
    name: 'Kenya',
    states: ['Kiambu', 'Kisumu', 'Mombasa', 'Nairobi', 'Nakuru'],
  },
  {
    code: 'ZA',
    name: 'South Africa',
    states: ['Eastern Cape', 'Free State', 'Gauteng', 'KwaZulu-Natal', 'Western Cape'],
  },
  {
    code: 'NZ',
    name: 'New Zealand',
    states: ['Auckland', 'Canterbury', 'Otago', 'Waikato', 'Wellington'],
  },
  {
    code: 'IE',
    name: 'Ireland',
    states: ['Cork', 'Dublin', 'Galway', 'Kildare', 'Limerick'],
  },
  {
    code: 'PL',
    name: 'Poland',
    states: ['Greater Poland', 'Lesser Poland', 'Lower Silesia', 'Masovia', 'Pomerania'],
  },
  {
    code: 'SA',
    name: 'Saudi Arabia',
    states: ['Eastern Province', 'Madinah', 'Makkah', 'Riyadh'],
  },
  {
    code: 'IL',
    name: 'Israel',
    states: ['Central', 'Haifa', 'Jerusalem', 'Northern', 'Southern', 'Tel Aviv'],
  },
];

const COUNTRY_BY_CODE = new Map<string, CountryLocationEntry>(
  COUNTRIES_AND_STATES.map((c) => [c.code.toUpperCase(), c]),
);

const COUNTRY_BY_NAME = new Map<string, CountryLocationEntry>(
  COUNTRIES_AND_STATES.map((c) => [c.name.toLowerCase(), c]),
);

const INDIA_STATE_CODE_MAP: Record<string, string> = {
  AN: 'Andaman and Nicobar Islands',
  AP: 'Andhra Pradesh',
  AR: 'Arunachal Pradesh',
  AS: 'Assam',
  BR: 'Bihar',
  CH: 'Chandigarh',
  CT: 'Chhattisgarh',
  CG: 'Chhattisgarh',
  DD: 'Dadra and Nagar Haveli and Daman and Diu',
  DH: 'Dadra and Nagar Haveli and Daman and Diu',
  DN: 'Dadra and Nagar Haveli and Daman and Diu',
  DL: 'Delhi',
  GA: 'Goa',
  GJ: 'Gujarat',
  HP: 'Himachal Pradesh',
  HR: 'Haryana',
  JH: 'Jharkhand',
  JK: 'Jammu and Kashmir',
  KA: 'Karnataka',
  KL: 'Kerala',
  LA: 'Ladakh',
  LD: 'Lakshadweep',
  MH: 'Maharashtra',
  ML: 'Meghalaya',
  MN: 'Manipur',
  MP: 'Madhya Pradesh',
  MZ: 'Mizoram',
  NL: 'Nagaland',
  OR: 'Odisha',
  OD: 'Odisha',
  PB: 'Punjab',
  PY: 'Puducherry',
  RJ: 'Rajasthan',
  SK: 'Sikkim',
  TG: 'Telangana',
  TS: 'Telangana',
  TN: 'Tamil Nadu',
  TR: 'Tripura',
  UK: 'Uttarakhand',
  UT: 'Uttarakhand',
  UA: 'Uttarakhand',
  UP: 'Uttar Pradesh',
  WB: 'West Bengal',
};

const US_STATE_CODE_MAP: Record<string, string> = {
  AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California',
  CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida',
  GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana',
  IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine',
  MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi',
  MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire',
  NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota',
  OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island',
  SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah',
  VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin',
  WY: 'Wyoming',
};

const CA_PROVINCE_CODE_MAP: Record<string, string> = {
  AB: 'Alberta', BC: 'British Columbia', MB: 'Manitoba', NB: 'New Brunswick',
  NL: 'Newfoundland and Labrador', NT: 'Northwest Territories', NS: 'Nova Scotia',
  NU: 'Nunavut', ON: 'Ontario', PE: 'Prince Edward Island', QC: 'Quebec',
  SK: 'Saskatchewan', YT: 'Yukon',
};

const AU_STATE_CODE_MAP: Record<string, string> = {
  ACT: 'Australian Capital Territory', NSW: 'New South Wales', NT: 'Northern Territory',
  QLD: 'Queensland', SA: 'South Australia', TAS: 'Tasmania',
  VIC: 'Victoria', WA: 'Western Australia',
};

export function resolveCountryName(input?: string | null): string {
  const clean = (input ?? '').trim();
  if (!clean || clean.toUpperCase() === 'ZZ') return '';
  const byCode = COUNTRY_BY_CODE.get(clean.toUpperCase());
  if (byCode) return byCode.name;
  if (clean.toUpperCase() === 'UK') return 'United Kingdom';
  if (clean.toUpperCase() === 'USA') return 'United States';
  if (clean.toUpperCase() === 'UAE') return 'United Arab Emirates';
  const byName = COUNTRY_BY_NAME.get(clean.toLowerCase());
  if (byName) return byName.name;
  return clean;
}

export function getStatesForCountry(countryName?: string | null): string[] {
  const resolved = resolveCountryName(countryName);
  if (!resolved) return [];
  return COUNTRY_BY_NAME.get(resolved.toLowerCase())?.states ?? [];
}

export function resolveStateName(countryName?: string | null, regionInput?: string | null): string {
  const cleanRegion = (regionInput ?? '').trim();
  if (!cleanRegion) return '';
  const resolvedCountry = resolveCountryName(countryName);
  const code = cleanRegion.toUpperCase();

  if (resolvedCountry === 'India' && INDIA_STATE_CODE_MAP[code]) {
    return INDIA_STATE_CODE_MAP[code];
  }
  if (resolvedCountry === 'United States' && US_STATE_CODE_MAP[code]) {
    return US_STATE_CODE_MAP[code];
  }
  if (resolvedCountry === 'Canada' && CA_PROVINCE_CODE_MAP[code]) {
    return CA_PROVINCE_CODE_MAP[code];
  }
  if (resolvedCountry === 'Australia' && AU_STATE_CODE_MAP[code]) {
    return AU_STATE_CODE_MAP[code];
  }
  if (resolvedCountry === 'United Kingdom') {
    if (code === 'ENG' || code === 'LND') return 'England';
    if (code === 'SCT') return 'Scotland';
    if (code === 'WLS') return 'Wales';
    if (code === 'NIR') return 'Northern Ireland';
  }
  if (resolvedCountry === 'United Arab Emirates' && code === 'DU') {
    return 'Dubai';
  }

  const states = getStatesForCountry(resolvedCountry);
  const exact = states.find((s) => s.toLowerCase() === cleanRegion.toLowerCase());
  if (exact) return exact;

  const partial = states.find(
    (s) =>
      s.toLowerCase().includes(cleanRegion.toLowerCase()) ||
      cleanRegion.toLowerCase().includes(s.toLowerCase()),
  );
  if (partial) return partial;

  return cleanRegion;
}

export function formatPublicLocation(params: {
  country?: string | null;
  state?: string | null;
  locationVisibility?: 'state_country' | 'country_only' | 'hidden';
  ageGroup?: 'minor_13_17' | 'adult_18_plus' | 'unspecified';
}): { country: string; state: string } {
  const rawCountry = (params.country ?? '').trim();
  const rawState = (params.state ?? '').trim();
  const visibility = params.locationVisibility ?? 'state_country';

  if (visibility === 'hidden') {
    return { country: '', state: '' };
  }
  // Protect minors (13-17) from exposing sub-country state/city publicly
  if (params.ageGroup === 'minor_13_17' || visibility === 'country_only') {
    return { country: rawCountry, state: '' };
  }
  return { country: rawCountry, state: rawState };
}

export interface CountryLanguageProfile {
  country: string;
  languageName: string;
  languageCode: string;
  isEnglishPrimary: boolean;
  timezoneOffsetMinutes: number;
  culturalSpots: string;
  casualGreetingExamples: string[];
  bilingualHint: string;
}

const COUNTRY_LANGUAGE_MAP: Record<string, Omit<CountryLanguageProfile, 'country'>> = {
  india: {
    languageName: 'Hindi / Hinglish',
    languageCode: 'hi',
    isEnglishPrimary: false,
    timezoneOffsetMinutes: 330,
    culturalSpots: 'neighborhood chai tapri, local cafes, college fest prep, metro commute',
    casualGreetingExamples: ['hey kya haal', 'arre nice goal yaar', 'abhi just free hua', 'haan bilkul'],
    bilingualHint: 'Naturally mix casual English and everyday Hinglish or regional expressions depending on your persona.',
  },
  'united states': {
    languageName: 'American English',
    languageCode: 'en',
    isEnglishPrimary: true,
    timezoneOffsetMinutes: -300,
    culturalSpots: 'local espresso bar, campus library, startup mixer, weekend trail',
    casualGreetingExamples: ['hey whats up', 'yo that sounds cool', 'just got off work'],
    bilingualHint: 'Write in natural, casual American English without foreign clichés.',
  },
  'united kingdom': {
    languageName: 'British English',
    languageCode: 'en',
    isEnglishPrimary: true,
    timezoneOffsetMinutes: 0,
    culturalSpots: 'pret coffee run, local pub quiz, university union, co-working loft',
    casualGreetingExamples: ['hey hows it going', 'hiya saw your profile', 'just grabbing a flat white'],
    bilingualHint: 'Write in natural casual UK English (e.g., cheers, mates, flat white, uni) sparingly and naturally.',
  },
  canada: {
    languageName: 'Canadian English',
    languageCode: 'en',
    isEnglishPrimary: true,
    timezoneOffsetMinutes: -300,
    culturalSpots: 'local roastery, campus commons, snowy walk, indie coffee shop',
    casualGreetingExamples: ['hey how is it going', 'saw your goals and had to say hi'],
    bilingualHint: 'Write in natural, friendly Canadian English (or light French-Canadian touch if in Quebec).',
  },
  australia: {
    languageName: 'Australian English',
    languageCode: 'en',
    isEnglishPrimary: true,
    timezoneOffsetMinutes: 600,
    culturalSpots: 'morning beach walk, specialty flat white cafe, uni library, coworking hub',
    casualGreetingExamples: ['hey how ya going', 'stoked to connect', 'just finished a coffee run'],
    bilingualHint: 'Write in natural, relaxed Australian English without overdoing stereotypes.',
  },
  'united arab emirates': {
    languageName: 'Arabic / English',
    languageCode: 'ar',
    isEnglishPrimary: false,
    timezoneOffsetMinutes: 240,
    culturalSpots: 'karak chai spot, Dubai coworking hub, late-night cafe, marina walk',
    casualGreetingExamples: ['marhaba! kaise ho', 'ahlan! really liked your goal', 'yalla let us build'],
    bilingualHint: 'Write naturally in Arabic or cosmopolitan UAE English with occasional Arabic phrases like ahlan, yalla, inshallah.',
  },
  singapore: {
    languageName: 'English / Singlish',
    languageCode: 'en',
    isEnglishPrimary: true,
    timezoneOffsetMinutes: 480,
    culturalSpots: 'kopitiam, hawker centre, NUS/NTU study spot, Bugis cafe',
    casualGreetingExamples: ['hey nice to meet u', 'just grabbed kopi', 'shiok goal tbh'],
    bilingualHint: 'Write in casual Singaporean English with occasional natural local touches like kopi, lah, or hawker food.',
  },
  germany: {
    languageName: 'German',
    languageCode: 'de',
    isEnglishPrimary: false,
    timezoneOffsetMinutes: 60,
    culturalSpots: 'Späti, Berlin/Munich coworking cafe, university Mensa, U-Bahn ride',
    casualGreetingExamples: ['hey wie gehts dir', 'hi mega spannendes Ziel', 'bin gerade im Cafe am Lernen'],
    bilingualHint: 'Write in natural casual German (du-form, relaxed texting) or natural German-English Denglisch.',
  },
  france: {
    languageName: 'French',
    languageCode: 'fr',
    isEnglishPrimary: false,
    timezoneOffsetMinutes: 60,
    culturalSpots: 'neighborhood boulangerie, Station F / cafe terrace, campus library, metro',
    casualGreetingExamples: ['salut ça va', 'trop cool ton projet', 'je sors juste de cours'],
    bilingualHint: 'Write in natural everyday casual French (tu-form, texting contractions like tkt, jsuis, trop bien) or Franglais.',
  },
  japan: {
    languageName: 'Japanese',
    languageCode: 'ja',
    isEnglishPrimary: false,
    timezoneOffsetMinutes: 540,
    culturalSpots: 'Doutor / local kissaten cafe, university circle, Shibuya/Kyoto coworking space, konbini',
    casualGreetingExamples: ['はじめまして！目標めっちゃいいね', '今カフェで作業してる', 'おつかれ！最近どう？'],
    bilingualHint: 'Write in natural casual Japanese (タメ口 or friendly casual です/ます, kanji+kana like real LINE/DM texts) or natural Japanese-English mix.',
  },
  'south korea': {
    languageName: 'Korean',
    languageCode: 'ko',
    isEnglishPrimary: false,
    timezoneOffsetMinutes: 540,
    culturalSpots: 'study cafe (스터디카페), Hongdae/Gangnam cafe, campus library, Han River walk',
    casualGreetingExamples: ['안녕하세요! 목표가 되게 멋지네요', '지금 카페에서 공부 중이에요', '반가워요ㅋㅋ'],
    bilingualHint: 'Write in natural casual Korean (friendly 반말/해요체 like real KakaoTalk texts) or Korean-English mix.',
  },
  netherlands: {
    languageName: 'Dutch',
    languageCode: 'nl',
    isEnglishPrimary: false,
    timezoneOffsetMinutes: 60,
    culturalSpots: 'canal cafe, bike commute, university library, coworking hub',
    casualGreetingExamples: ['hoi alles goed', 'super tof doel heb je', 'net klaar met college'],
    bilingualHint: 'Write in natural casual Dutch or Dutch-English.',
  },
  sweden: {
    languageName: 'Swedish',
    languageCode: 'sv',
    isEnglishPrimary: false,
    timezoneOffsetMinutes: 60,
    culturalSpots: 'fika coffee shop, KTH/Uppsala campus, coworking loft',
    casualGreetingExamples: ['hej hur är läget', 'grymt mål du har', 'tar en snabb fika nu'],
    bilingualHint: 'Write in natural casual Swedish or Swedish-English.',
  },
  switzerland: {
    languageName: 'German / French',
    languageCode: 'de',
    isEnglishPrimary: false,
    timezoneOffsetMinutes: 60,
    culturalSpots: 'lakefront cafe, ETH/EPFL library, SBB train ride',
    casualGreetingExamples: ['hoi wie gaats', 'mega spannends projekt', 'salut ça va'],
    bilingualHint: 'Write in natural Swiss-German, French, or English depending on canton (French in Geneva/Vaud, German in Zurich/Bern).',
  },
  spain: {
    languageName: 'Spanish',
    languageCode: 'es',
    isEnglishPrimary: false,
    timezoneOffsetMinutes: 60,
    culturalSpots: 'café con leche terrace, Madrid/Barcelona coworking, uni campus',
    casualGreetingExamples: ['hola qué tal', 'qué guay tu proyecto', 'acabo de salir de clase'],
    bilingualHint: 'Write in natural casual Peninsular Spanish (qué guay, vale, tío/tía lightly) or Spanglish.',
  },
  italy: {
    languageName: 'Italian',
    languageCode: 'it',
    isEnglishPrimary: false,
    timezoneOffsetMinutes: 60,
    culturalSpots: 'espresso bar, university study room, piazza cafe',
    casualGreetingExamples: ['ciao come va', 'bellissimo obiettivo', 'appena finito di studiare'],
    bilingualHint: 'Write in natural casual Italian (tu-form texting) or Italian-English.',
  },
  brazil: {
    languageName: 'Portuguese',
    languageCode: 'pt',
    isEnglishPrimary: false,
    timezoneOffsetMinutes: -180,
    culturalSpots: 'padaria cafe, Pinheiros/Ipanema coworking, USP/campus spot',
    casualGreetingExamples: ['oi tudo bem', 'achei muito massa seu objetivo', 'tô aqui tomando um café e codando'],
    bilingualHint: 'Write in natural Brazilian Portuguese (massa, tô, beleza, kkk sparingly) or Portuguese-English.',
  },
  mexico: {
    languageName: 'Spanish',
    languageCode: 'es',
    isEnglishPrimary: false,
    timezoneOffsetMinutes: -360,
    culturalSpots: 'Roma/Condesa cafe, UNAM/Tec campus, coworking studio',
    casualGreetingExamples: ['hola qué onda', 'qué chido lo que estás armando', 'ando aquí en un café'],
    bilingualHint: 'Write in natural Mexican Spanish (qué onda, qué chido, ahorita) or Spanglish.',
  },
  indonesia: {
    languageName: 'Indonesian',
    languageCode: 'id',
    isEnglishPrimary: false,
    timezoneOffsetMinutes: 420,
    culturalSpots: 'kopi susu cafe, Jakarta/Bandung coworking, UI/ITB campus',
    casualGreetingExamples: ['halo apa kabar', 'keren banget goal kamu', 'lagi nugas di cafe nih'],
    bilingualHint: 'Write in natural casual Bahasa Indonesia (aku/kamu, sih, nih, banget) or Jaksel Indo-English mix.',
  },
  malaysia: {
    languageName: 'Malay / English',
    languageCode: 'ms',
    isEnglishPrimary: false,
    timezoneOffsetMinutes: 480,
    culturalSpots: 'mamak stall, KL coworking cafe, UM/Sunway campus',
    casualGreetingExamples: ['hey apa khabar', 'best gila goal tu', 'baru lepas class ni'],
    bilingualHint: 'Write in natural casual Bahasa Melayu or Manglish (Malay-English mix).',
  },
  philippines: {
    languageName: 'Tagalog / English',
    languageCode: 'tl',
    isEnglishPrimary: false,
    timezoneOffsetMinutes: 480,
    culturalSpots: 'BGC/Katipunan coffee shop, campus library, coworking lounge',
    casualGreetingExamples: ['hey kamusta', 'ang cool ng goal mo', 'kakauwi ko lang from work'],
    bilingualHint: 'Write in natural Taglish (casual Tagalog + English mix used in Metro Manila/Cebu).',
  },
  thailand: {
    languageName: 'Thai',
    languageCode: 'th',
    isEnglishPrimary: false,
    timezoneOffsetMinutes: 420,
    culturalSpots: 'Ari/Thonglor specialty cafe, Chula/Thammasat campus, coworking hub',
    casualGreetingExamples: ['สวัสดีครับ/ค่ะ ยินดีที่ได้รู้จักนะ', 'เป้าหมายเจ๋งมากเลย', 'เพิ่งเลิกเรียนเลย'],
    bilingualHint: 'Write in natural casual Thai (friendly particles นะ, เลย, ครับ/ค่ะ) or Thai-English mix.',
  },
  vietnam: {
    languageName: 'Vietnamese',
    languageCode: 'vi',
    isEnglishPrimary: false,
    timezoneOffsetMinutes: 420,
    culturalSpots: 'cà phê sữa đá street cafe, Saigon/Hanoi coworking, university library',
    casualGreetingExamples: ['chào bạn nhé', 'mục tiêu của bạn hay quá', 'mình đang ngồi cafe làm project'],
    bilingualHint: 'Write in natural casual Vietnamese (mình/bạn, nha, nhé) or Vietnamese-English mix.',
  },
  bangladesh: {
    languageName: 'Bengali',
    languageCode: 'bn',
    isEnglishPrimary: false,
    timezoneOffsetMinutes: 360,
    culturalSpots: 'Dhanmondi tea stall, BUET/DU campus, Gulshan cafe',
    casualGreetingExamples: ['hi kemon acho', 'তোমার গোলটা দারুণ', 'just ekta cha khacchi'],
    bilingualHint: 'Write in natural casual Bengali (Bengali script or friendly Banglish) + English.',
  },
  pakistan: {
    languageName: 'Urdu / English',
    languageCode: 'ur',
    isEnglishPrimary: false,
    timezoneOffsetMinutes: 300,
    culturalSpots: 'chai dhaba, LUMS/NUST campus, Gulberg/F-7 coffee spot',
    casualGreetingExamples: ['salam kya haal hai', 'bohat zabardast goal hai yaar', 'bas abhi uni se nikla'],
    bilingualHint: 'Write in natural casual Roman Urdu / English mix used by students and builders in Pakistan.',
  },
  nepal: {
    languageName: 'Nepali',
    languageCode: 'ne',
    isEnglishPrimary: false,
    timezoneOffsetMinutes: 345,
    culturalSpots: 'Thamel/Patan chiya cafe, Pulchowk/KU campus, momo spot',
    casualGreetingExamples: ['namaste k chha', 'ramro goal raichha timro', 'chiya khadai kaam garirachu'],
    bilingualHint: 'Write in natural casual Nepali (Romanized Nepali or Devanagari) + English.',
  },
  'sri lanka': {
    languageName: 'Sinhala / English',
    languageCode: 'si',
    isEnglishPrimary: false,
    timezoneOffsetMinutes: 330,
    culturalSpots: 'Colombo/Kandy coffee house, UOM/Peradeniya campus, Galle Face walk',
    casualGreetingExamples: ['kohomada machan', 'super goal ekak ne', 'just finished lectures'],
    bilingualHint: 'Write in natural Sri Lankan English with occasional friendly Sinhala/Tamil casual touches.',
  },
  nigeria: {
    languageName: 'Nigerian English / Pidgin',
    languageCode: 'en',
    isEnglishPrimary: true,
    timezoneOffsetMinutes: 60,
    culturalSpots: 'Yaba/Lekki coworking hub, Unilag/UI campus, weekend tech meetup',
    casualGreetingExamples: ['how far my guy', 'omo your goal make sense', 'just wrap up work for today'],
    bilingualHint: 'Write in natural Nigerian English with subtle warm Pidgin expressions where natural.',
  },
  kenya: {
    languageName: 'English / Swahili',
    languageCode: 'en',
    isEnglishPrimary: true,
    timezoneOffsetMinutes: 180,
    culturalSpots: 'Kilimani coffee cafe, iHub/campus lab, Nairobi tech meetup',
    casualGreetingExamples: ['mambo vipi', 'sawa sawa nice goal', 'just wrapped up classes'],
    bilingualHint: 'Write in natural Kenyan English with occasional warm Swahili greetings like mambo, poa, sawa.',
  },
  'south africa': {
    languageName: 'South African English',
    languageCode: 'en',
    isEnglishPrimary: true,
    timezoneOffsetMinutes: 120,
    culturalSpots: 'Sea Point coffee bar, UCT/Wits campus, Rosebank coworking spot',
    casualGreetingExamples: ['howzit how are things', 'lekker goal honestly', 'just grabbed coffee'],
    bilingualHint: 'Write in natural South African English (howzit, lekker, ja lightly).',
  },
  'new zealand': {
    languageName: 'New Zealand English',
    languageCode: 'en',
    isEnglishPrimary: true,
    timezoneOffsetMinutes: 720,
    culturalSpots: 'Wellington/Auckland flat white roastery, campus library, coastal trail',
    casualGreetingExamples: ['kia ora hows it going', 'chur keen on that goal', 'just wrapped up uni'],
    bilingualHint: 'Write in natural friendly Kiwi English.',
  },
  ireland: {
    languageName: 'Irish English',
    languageCode: 'en',
    isEnglishPrimary: true,
    timezoneOffsetMinutes: 0,
    culturalSpots: 'Dublin/Galway coffee shop, Trinity/UCD campus, coworking studio',
    casualGreetingExamples: ['hey whats the craic', 'deadly goal tbh', 'just back from college'],
    bilingualHint: 'Write in natural casual Irish English.',
  },
  poland: {
    languageName: 'Polish',
    languageCode: 'pl',
    isEnglishPrimary: false,
    timezoneOffsetMinutes: 60,
    culturalSpots: 'Warsaw/Krakow specialty kawiarnia, PW/UJ campus, coworking loft',
    casualGreetingExamples: ['hej co tam u ciebie', 'super cel naprawdę', 'właśnie kończę projekt'],
    bilingualHint: 'Write in natural casual Polish (ty-form) or Polish-English.',
  },
  'saudi arabia': {
    languageName: 'Arabic',
    languageCode: 'ar',
    isEnglishPrimary: false,
    timezoneOffsetMinutes: 180,
    culturalSpots: 'specialty coffee lounge, Riyadh/Jeddah tech hub, KFUPM/KSU campus',
    casualGreetingExamples: ['أهلاً كيف حالك', 'هدفك مرة رهيب', 'توني مخلص شغل'],
    bilingualHint: 'Write in natural friendly Saudi/Gulf Arabic (or Arabic-English mix).',
  },
  israel: {
    languageName: 'Hebrew',
    languageCode: 'he',
    isEnglishPrimary: false,
    timezoneOffsetMinutes: 120,
    culturalSpots: 'Rothschild cafe, Tel Aviv/Haifa coworking space, Technion/TAU campus',
    casualGreetingExamples: ['היי מה קורה', 'אחלה מטרה ממש', 'סיימתי עכשיו לעבוד'],
    bilingualHint: 'Write in natural casual Israeli Hebrew (slang-friendly, direct) or Hebrew-English.',
  },
};

const INDIA_STATE_FLAVOR: Record<string, { culturalSpots: string; languageHint: string }> = {
  maharashtra: {
    culturalSpots: 'Marine Drive / Bandra cafe, cutting chai tapri, Powai/Pune coworking',
    languageHint: 'Occasional Mumbai/Pune casual touch (like kya scene, mast, tapri) if bilingual.',
  },
  karnataka: {
    culturalSpots: 'Indiranagar/Koramangala third-wave coffee spot, filter coffee darshini, Bengaluru startup meetup',
    languageHint: 'Bengaluru builder/student vibe (filter coffee, Indiranagar, tech meetups).',
  },
  'tamil nadu': {
    culturalSpots: 'Besant Nagar beach cafe, degree filter coffee spot, Chennai IITM/Anna Univ hub',
    languageHint: 'Chennai student/builder vibe (filter coffee, Marina walk, casual local touch).',
  },
  telangana: {
    culturalSpots: 'Jubilee Hills cafe, HITEC City tech hub, Osmania/IIIT campus',
    languageHint: 'Hyderabad student/tech vibe (Irani chai, HITEC City, chill local touch).',
  },
  'west bengal': {
    culturalSpots: 'College Street coffee house, Park Street cafe, Salt Lake Sector V',
    languageHint: 'Kolkata thoughtful/creative vibe (adda over coffee, College Street, friendly tone).',
  },
  punjab: {
    culturalSpots: 'Sector 17 cafe, Panjab Univ/PEC campus, late-night lassi or coffee run',
    languageHint: 'Warm Punjabi/Chandigarh student/founder vibe.',
  },
  gujarat: {
    culturalSpots: 'Sindhu Bhavan cafe, IIM/DA-IICT side hub, riverfront walk',
    languageHint: 'Grounded Ahmedabad/Surat builder & student vibe.',
  },
  kerala: {
    culturalSpots: 'Kochi Fort cafe, Technopark/CUSAT hub, evening kattan chaya spot',
    languageHint: 'Kochi/Trivandrum relaxed tech & creative vibe.',
  },
  rajasthan: {
    culturalSpots: 'C-Scheme Jaipur cafe, MNIT/BITS campus vibe, evening terrace hangout',
    languageHint: 'Jaipur/Udaipur chill student & founder vibe.',
  },
};

export function getCountryLanguageProfile(
  country?: string | null,
  state?: string | null,
): CountryLanguageProfile {
  const resolvedCountry = resolveCountryName(country) || 'India';
  const key = resolvedCountry.toLowerCase();
  const base = COUNTRY_LANGUAGE_MAP[key] ?? {
    languageName: 'English',
    languageCode: 'en',
    isEnglishPrimary: true,
    timezoneOffsetMinutes: 0,
    culturalSpots: 'local coffee shop, university library, neighborhood coworking hub',
    casualGreetingExamples: ['hey how is it going', 'cool goal you shared'],
    bilingualHint: `Write naturally like a young adult living in ${resolvedCountry}.`,
  };

  if (key === 'india' && state) {
    const stateFlavor = INDIA_STATE_FLAVOR[state.trim().toLowerCase()];
    if (stateFlavor) {
      return {
        country: resolvedCountry,
        ...base,
        culturalSpots: stateFlavor.culturalSpots,
        bilingualHint: `${base.bilingualHint} ${stateFlavor.languageHint}`,
      };
    }
  }

  if (key === 'canada' && state && state.trim().toLowerCase() === 'quebec') {
    return {
      country: resolvedCountry,
      ...base,
      languageName: 'French / English',
      languageCode: 'fr',
      isEnglishPrimary: false,
      culturalSpots: 'Montreal Mile End cafe, McGill/UdeM campus, plateau coworking',
      casualGreetingExamples: ['salut ça va bien', 'super projet tbh', 'je suis au café là'],
      bilingualHint: 'Write naturally in Quebec French or Montreal Franglais.',
    };
  }

  return {
    country: resolvedCountry,
    ...base,
  };
}

