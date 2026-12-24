// Two-level genre taxonomy: Spotify / Apple genre tags go into a broad channel
// and a sub-genre inside it. Rules are checked in order and the first match
// wins, so specific patterns (regional, "dance pop") come before broad ones.

const RULES = [
  // Regional scenes first: "korean indie" belongs with Korean music, not Indie.
  ["K-pop / Korean", "K-pop", /\bk-?pop\b/],
  ["K-pop / Korean", "Korean Hip-hop", /\b(korean|k-)\s?(hip.?hop|rap)\b|k-rap/],
  ["K-pop / Korean", "Korean R&B", /korean (r&b|soul)|k-r&b/],
  ["K-pop / Korean", "Korean Indie / Rock", /korean (indie|rock|alternative|shoegaze|folk|punk|city pop)|k-indie|k-rock/],
  ["K-pop / Korean", "Korean Ballad", /korean ballad|k-ballad/],
  ["K-pop / Korean", "Korean Other", /\bkorean\b|\bk-/],
  ["J-pop / Japanese", "J-rock", /j-?rock|japanese (rock|indie|punk|metal|shoegaze)|visual kei/],
  ["J-pop / Japanese", "City Pop", /city pop/],
  ["J-pop / Japanese", "Anime / Vocaloid", /anime|vocaloid|anisong/],
  ["J-pop / Japanese", "Japanese Hip-hop / R&B", /japanese (hip.?hop|rap|r&b)|j-rap/],
  ["J-pop / Japanese", "J-pop", /j-?pop|japanese|\bj-|shibuya-kei|kay[oō]kyoku|yakousei/],
  ["Latin", "Reggaeton / Urbano", /reggaet[oó]n|urbano|latin trap|dembow/],
  ["Latin", "Regional Mexicano", /mexican|corrido|banda|norte[nñ]o|ranchera|mariachi|m[uú]sica mexicana/],
  ["Latin", "Latin Pop", /latin pop|pop latino/],
  ["Latin", "Salsa / Tropical", /salsa|bachata|cumbia|merengue|tropical/],
  ["Latin", "Bossa Nova / MPB", /bossa|mpb|samba|brazil|sertanejo|funk carioca/],
  ["Latin", "Latin Other", /latin|latino|spanish|tango|flamenco/],
  ["Reggae / African", "Afrobeats", /afro|amapiano|highlife|african/],
  ["Reggae / African", "Reggae / Dub", /reggae|dancehall|\bdub\b|ska\b|rocksteady/],

  // Hip-hop before Rock and Electronic so "rap rock" and "trap" stay here.
  ["Hip-hop / Rap", "Trap / Drill", /\btrap\b|drill|phonk/],
  ["Hip-hop / Rap", "Jazz Rap / Boom Bap", /jazz rap|boom bap|conscious|east coast/],
  ["Hip-hop / Rap", "Alternative Hip-hop", /alternative hip.?hop|abstract|experimental hip.?hop|underground hip.?hop/],
  ["Hip-hop / Rap", "UK Rap / Grime", /grime|uk (hip.?hop|rap)/],
  ["Hip-hop / Rap", "Hip-hop", /hip.?hop|\brap\b|rapper|gangsta|west coast|southern hip/],
  ["R&B / Soul", "Neo Soul", /neo.?soul/],
  ["R&B / Soul", "Alternative R&B", /alternative r&b|alt r&b|indie r&b/],
  ["R&B / Soul", "R&B", /r&b|rhythm and blues|\brnb\b/],
  ["R&B / Soul", "Classic Soul / Funk", /motown|classic soul|northern soul|\bfunk\b|\bsoul\b|doo-?wop/],
  ["R&B / Soul", "Gospel", /gospel/],

  ["Metal", "Extreme Metal", /death|black metal|grind|deathcore|thrash/],
  ["Metal", "Metalcore / Nu Metal", /metalcore|nu metal|djent|post-hardcore/],
  ["Metal", "Metal", /metal/],
  ["Punk / Hardcore", "Emo", /\bemo\b|midwest emo|screamo/],
  ["Punk / Hardcore", "Pop Punk", /pop punk/],
  ["Punk / Hardcore", "Punk / Hardcore", /punk|hardcore|riot grrrl/],

  ["Indie / Alternative", "Shoegaze / Dream Pop", /shoegaze|dream pop|slowcore/],
  ["Indie / Alternative", "Bedroom Pop / Lo-fi", /bedroom|lo-?fi/],
  ["Indie / Alternative", "Indie Pop", /indie pop|indietronica|chamber pop|twee/],
  ["Indie / Alternative", "Indie Rock", /indie rock|garage rock|post-punk|math rock|post-rock|noise rock/],
  ["Indie / Alternative", "Indie / Alternative", /indie|alternative|\balt\b/],
  ["Rock", "Art / Prog Rock", /art rock|prog|psychedel|krautrock/],
  ["Rock", "Classic Rock", /classic rock|blues rock|hard rock|glam|album rock/],
  ["Rock", "Rock", /rock|grunge|britpop/],

  ["Pop", "Dance Pop", /dance pop|europop/],
  ["Pop", "Synth-pop", /synth.?pop|new wave/],
  ["Pop", "Hyperpop", /hyperpop|pc music|glitchcore/],
  ["Pop", "Art Pop", /art pop|baroque pop/],
  ["Pop", "C-pop / Mandopop", /c-?pop|mandopop|cantopop|chinese|taiwan/],

  ["Electronic", "House", /house/],
  ["Electronic", "Techno", /techno/],
  ["Electronic", "Drum and Bass / UK Garage", /drum and bass|drum.?n.?bass|\bdnb\b|jungle|garage|breakbeat|2-step|dubstep|bass music/],
  ["Electronic", "Trance / EDM", /trance|edm|big room|electro house|future bass|hardstyle/],
  ["Electronic", "Downtempo / Trip-hop", /downtempo|trip.?hop|chillout|chillwave/],
  ["Electronic", "IDM / Experimental Electronic", /idm|glitch|footwork|deconstructed/],
  ["Electronic", "Electronic / Dance", /electro|electronic|electronica|dance|disco|club/],

  ["Pop", "Ballad / Adult Pop", /ballad|adult|soft rock|easy listening/],
  ["Pop", "Pop", /pop/],

  ["Jazz / Blues", "Jazz Fusion / Nu Jazz", /fusion|nu jazz|jazz funk|acid jazz/],
  ["Jazz / Blues", "Bebop / Hard Bop", /bebop|hard bop|cool jazz|swing|big band/],
  ["Jazz / Blues", "Free / Avant-garde Jazz", /free jazz|avant-garde jazz|spiritual jazz/],
  ["Jazz / Blues", "Blues", /blues/],
  ["Jazz / Blues", "Jazz", /jazz/],
  ["Classical", "Contemporary Classical", /contemporary classical|minimalis|modern classical|neoclassical|post-minimal/],
  ["Classical", "Film / Game Score", /soundtrack|score|video game|orchestral/],
  ["Classical", "Opera / Choral", /opera|choral|choir/],
  ["Classical", "Classical", /classical|baroque|romantic era|symphon|piano|string quartet/],
  ["Ambient / Experimental", "Ambient", /ambient|drone|new age/],
  ["Ambient / Experimental", "Experimental / Noise", /experimental|noise|avant-garde|musique|sound art/],
  ["Folk / Country", "Singer-songwriter", /singer.?songwriter/],
  ["Folk / Country", "Country / Americana", /country|americana|bluegrass|honky/],
  ["Folk / Country", "Folk", /folk|acoustic/]
];

// Tags that describe the catalog, not a genre (Apple returns "Music" on every song).
const IGNORED = new Set(["music", "musique", "musik", "音楽", "음악"]);

// Channel-wide or catch-all sub-genres. Everything else counts as a specific
// taste when measuring depth.
const BROAD_SUBS = new Set([
  "K-pop", "Korean Other", "J-pop", "Latin Pop", "Latin Other", "Hip-hop", "R&B", "Metal", "Punk / Hardcore",
  "Indie / Alternative", "Rock", "Pop", "Electronic / Dance", "Jazz", "Blues", "Classical", "Ambient", "Folk", "Other"
]);

export function isSpecificSub(sub) {
  return !BROAD_SUBS.has(sub);
}

const REGION_PREFIX = { KR: "korean", JP: "japanese" };
const REGION_POP = { KR: "k-pop", JP: "j-pop" };

// MusicBrainz tags a Korean indie band "indie rock" where Spotify says "korean
// indie". Add the region so both land in the same channel. Styles without a
// regional sub-genre (jazz, electronic, classical) keep their own channel.
export function localizeGenre(genre, country) {
  const value = String(genre || "").toLowerCase();
  const prefix = REGION_PREFIX[country];
  if (!prefix || /\b[kj]-|korean|japanese|city pop|anime|vocaloid|visual kei/.test(value)) return value;
  if (/indie|rock|alternative|shoegaze|dream pop|punk|folk/.test(value)) {
    return `${prefix} ${/rock|punk|shoegaze|folk|indie|alternative/.test(value) ? value : `indie ${value}`}`;
  }
  if (/hip.?hop|\brap\b|\btrap\b|boom bap|drill/.test(value)) return `${prefix} hip hop`;
  if (/r&b|soul/.test(value)) return `${prefix} r&b`;
  if (country === "KR" && /ballad/.test(value)) return "korean ballad";
  if (/\bpop\b/.test(value)) return REGION_POP[country];
  return value;
}

export const GENRE_CHANNELS = [...new Set(RULES.map(([channel]) => channel)), "Other"];

// Returns { channel, sub } or null when the tag carries no genre information.
export function classifyGenre(genre) {
  const value = String(genre || "").trim().toLowerCase();
  if (!value || IGNORED.has(value)) return null;
  for (const [channel, sub, pattern] of RULES) {
    if (pattern.test(value)) return { channel, sub };
  }
  return { channel: "Other", sub: "Other" };
}
