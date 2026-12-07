const saved = JSON.parse(localStorage.getItem('fsim-settings') || '{}').lang;
export let lang = saved || 'en';

const EN = {
  'FSim — Jet Savaş Simülatörü': 'FSim — Jet Combat Simulator',
  'Yükleniyor…': 'Loading…',
  '{ac} yükleniyor, arazi hesaplanıyor…': 'Loading {ac}, generating terrain…',
  'Arazi ve şehir oluşturuluyor…': 'Building terrain and city…',
  'Efektler hazırlanıyor…': 'Preparing effects…',
  'Gölgelendiriciler derleniyor…': 'Compiling shaders…',
  'Hazır': 'Ready',
  'Hata: {msg}': 'Error: {msg}',
  'JET SAVAŞ SİMÜLATÖRÜ': 'JET COMBAT SIMULATOR',
  'Uçuş': 'Flight', 'Ayarlar': 'Settings', 'Kontroller': 'Controls',
  'Uçak': 'Aircraft', 'Mod': 'Mode', 'Serbest Uçuş': 'Free Flight',
  'Başlangıç': 'Start', 'Pistten kalkış': 'Runway takeoff', 'Havada': 'Airborne',
  'Düşman sayısı': 'Enemy count', 'Düşman uçağı': 'Enemy aircraft', 'Rastgele': 'Random',
  'Zorluk': 'Difficulty', 'Kolay': 'Easy', 'Zor': 'Hard',
  'Kanat uçağı (müttefik)': 'Wingmen (allied)', 'Yok': 'None',
  'Görüntü ve kontrol': 'Display and controls', 'Kontrol': 'Controls',
  'Fare ile nişan': 'Mouse aim', 'Klavye': 'Keyboard',
  'Grafik kalitesi': 'Graphics quality', 'Düşük': 'Low', 'Orta': 'Medium', 'Yüksek': 'High',
  'Günün saati': 'Time of day', 'Öğle': 'Noon', 'Gün batımı': 'Sunset', 'Alacakaranlık': 'Dusk',
  'Vuruş kamerası': 'Kill camera', 'Açık': 'On', 'Kapalı': 'Off',
  'Ses': 'Sound', 'Ses seviyesi': 'Volume', 'Menü müziği': 'Menu music',
  'Dil / Language': 'Language / Dil',
  'Mobil kontrol': 'Mobile controls', 'Jiroskop': 'Gyroscope', 'Dokunmatik çubuk': 'Touch stick',
  'Jiroskop hassasiyeti': 'Gyro sensitivity', 'Telefonu yatay çevirin': 'Rotate your phone to landscape',
  'Jiroskop ortalandı': 'Gyro recentered',
  'Dokunmatik': 'Touch',
  'Telefonu eğ: burun ve tonoz (jiroskop)': 'Tilt the phone: pitch and roll (gyroscope)',
  'Sol kenar: gaz kolu (üst bölüm art yakıcı)': 'Left edge: throttle (top section is afterburner)',
  'GUN: top · MSL: füze · FLR: flare': 'GUN: cannon · MSL: missile · FLR: flares',
  'TGT: hedef · WPN: silah · CAM: kamera': 'TGT: target · WPN: weapon · CAM: camera',
  'TVC: süper manevra · BRK: fren · GEAR: iniş takımı': 'TVC: super-maneuver · BRK: brakes · GEAR: landing gear',
  '⊕: jiroskobu ortala · ❚❚: duraklat': '⊕: recenter gyro · ❚❚: pause',
  'Jiroskop bulunamadı — dokunmatik çubuk kullanılıyor (jiroskop için HTTPS gerekir)': 'Gyroscope not available — using touch stick (gyro requires HTTPS)',
  'Klavye ve fare': 'Keyboard and mouse',
  'burun aşağı/yukarı': 'nose down/up', 'tonoz (roll)': 'roll', 'dümen (yaw)': 'rudder (yaw)',
  'gaz + / −': 'throttle + / −', 'Fare': 'Mouse', 'nişan (fare modunda)': 'aim (mouse mode)',
  'Boşluk': 'Space', 'Sol tık': 'Left click', 'top': 'gun', 'Sağ tık': 'Right click', 'füze': 'missile',
  'silah değiştir (1-4)': 'switch weapon (1-4)', 'hedef seç': 'select target',
  'iniş takımı': 'landing gear', 'hava freni / fren': 'airbrake / brakes',
  '(basılı) süper manevra': '(hold) super-maneuver', 'kamera değiştir': 'change camera',
  'Orta tık': 'Middle click', 'serbest bakış': 'free look', 'füze kamerası': 'missile camera',
  'fare/klavye modu': 'mouse/keyboard mode', 'HUD gizle': 'hide HUD', 'duraklat': 'pause',
  'BAŞLA': 'START', 'DURAKLATILDI': 'PAUSED', 'Devam': 'Resume', 'Yeniden Başlat': 'Restart',
  'Ana Menü': 'Main Menu', 'DÜŞÜRÜLDÜN': 'SHOT DOWN', 'KAZA': 'CRASHED', 'Tekrar Uç': 'Fly Again',
  'Model yükleniyor…': 'Loading model…',
  'Grafik kalitesi değişikliği için sayfa yeniden yüklenecek. Devam?': 'The page will reload to change graphics quality. Continue?',
  'Günün saati değişikliği için sayfa yeniden yüklenecek. Devam?': 'The page will reload to change the time of day. Continue?',
  'Azami hız': 'Top speed', 'İtki': 'Thrust', 'İtki/ağırlık': 'Thrust/weight', 'G limiti': 'G limit',
  'Tonoz hızı': 'Roll rate', 'İtki vektörü': 'Thrust vectoring', 'Gizlilik': 'Stealth', 'Top': 'Gun',
  'Füzeler': 'Missiles', 'Karşı tedbir': 'Countermeasures', 'mermi': 'rounds',
  'Pistte: Shift ile gaz ver (art yakıcı için tam gaz), ~300 km/sa hızda S ile burnu kaldır. G: iniş takımı.':
    'On the runway: throttle up with Shift (full for afterburner), rotate with S at ~300 km/h. G: landing gear.',
  'Serbest uçuş. Şehir doğuda, havalimanı batıda. Pistte durunca ikmal/onarım yapılır.':
    'Free flight. The city is to the east, the airbase to the west. Stop on the runway to rearm/repair.',
  'Dogfight! T: hedef, R: silah, kilitlenince F: füze. N: füze kamerası, Alt: serbest bakış.':
    'Dogfight! T: target, R: weapon, F: missile once locked. N: missile camera, Alt: free look.',
  'Kartal': 'Eagle', 'Şahin': 'Hawk', 'Sen': 'You', 'Kaza': 'Crash',
  'DALGA {n}: {c} düşman': 'WAVE {n}: {c} enemies',
  '{who} seni düşürdü': '{who} shot you down',
  'Kaza: {info}': 'Crash: {info}',
  'düşürüldü': 'shot down',
  '+{n} PUAN': '+{n} POINTS',
  '{who} füze attı! ({m})': '{who} fired a missile! ({m})',
  'YENİ REKOR!': 'NEW RECORD!',
  'Düşürülen': 'Kills', 'Dalga': 'Wave', 'Süre': 'Time', 'Skor': 'Score', 'Rekor': 'Best',
  'İniş takımı AÇIK': 'Landing gear DOWN', 'İniş takımı KAPALI': 'Landing gear UP',
  'Kamera': 'Camera', 'Takip': 'Chase', 'Kokpit': 'Cockpit', 'Serbest yörünge': 'Free orbit', 'Hedef': 'Target', 'Geçiş': 'Flyby',
  'Kontrol: Fare ile nişan': 'Controls: Mouse aim', 'Kontrol: Klavye': 'Controls: Keyboard',
  'Takip edilecek füze yok': 'No missile to follow',
  'Hedef: {t}': 'Target: {t}', 'Silah: {w}': 'Weapon: {w}',
  'Füze kalmadı': 'Out of missiles',
  '{m} ateşlendi': '{m} away', ' (kilitsiz)': ' (no lock)',
  'Bilinç geri geldi': 'Consciousness regained', 'G-LOC! Bilinç kaybı': 'G-LOC! Blacked out',
  'İMHA': 'DESTROYED', 'FÜZE KAMERASI': 'MISSILE CAMERA', 'DÜŞÜRÜLDÜ': 'SHOT DOWN',
  'İkmal ve onarım tamamlandı': 'Rearm and repair complete',
  'DALGA {n} TAMAMLANDI  +{b}': 'WAVE {n} COMPLETE  +{b}',
  'Gövde üstü iniş': 'Belly landing', 'Araziye çarpma': 'Hit the terrain', 'Sert iniş': 'Hard landing',
  'SKOR': 'SCORE', 'DALGA': 'WAVE', 'DÜŞMAN': 'ENEMY', 'REKOR': 'BEST',
  'Çağrı adı': 'Callsign', 'Yeni oda': 'New room', 'Oda oluştur': 'Create room', 'Oda kodu': 'Room code', 'Katıl': 'Join',
  'Odadan ayrıl': 'Leave room', 'Kodu arkadaşlarınla paylaş. Herkes BAŞLA ile savaşa katılır.': 'Share the code with friends. Everyone joins the fight with START.',
  'Bağlanıyor…': 'Connecting…', 'Oda bulunamadı': 'Room not found', 'Oda dolu': 'Room is full', 'Sürüm uyumsuz': 'Version mismatch',
  'Bağlantı zaman aşımı': 'Connection timed out', 'Geçersiz oda kodu': 'Invalid room code', 'Bağlantı hatası: {msg}': 'Connection error: {msg}',
  'PeerJS yüklenemedi (internet bağlantısı gerekli)': 'Could not load PeerJS (internet connection required)',
  'Oda kapandı: kurucu ayrıldı': 'Room closed: host left', '{name} odaya katıldı': '{name} joined the room', '{name} odadan ayrıldı': '{name} left the room',
  'Önce bir oda oluşturun veya bir odaya katılın': 'Create or join a room first', 'Skor tablosu': 'Scoreboard', 'ODA': 'ROOM',
  'Online it dalaşı! T: hedef, R: silah, kilitlenince F: füze. Duraklatınca oyun durmaz.': 'Online dogfight! T: target, R: weapon, F: missile when locked. Pausing does not stop the game.',
  'Pistte: soldaki gaz çubuğunu yukarı it, ~300 km/sa hızda burnu kaldır (telefonu kendine yatır ya da çubuğu aşağı çek). GEAR: iniş takımı.': 'On the runway: push the throttle on the left up, at ~300 km/h raise the nose (tilt the phone toward you or pull the stick down). GEAR: landing gear.',
  'Online it dalaşı! TGT: hedef, WPN: silah, kilitlenince MSL: füze. Duraklatınca oyun durmaz.': 'Online dogfight! TGT: target, WPN: weapon, MSL: missile when locked. Pausing does not stop the game.',
  'Dogfight! TGT: hedef, WPN: silah, kilitlenince MSL: füze, FLR: flare.': 'Dogfight! TGT: target, WPN: weapon, MSL: missile when locked, FLR: flares.',
  'İKMAL TAMAMLANDI': 'REARM COMPLETE', 'İKMAL / ONARIM': 'REARM / REPAIR', 'HASAR DURUMU': 'DAMAGE',
};

const AC_EN = {
  f16: {
    origin: 'USA — General Dynamics / Lockheed Martin',
    desc: 'Light, agile single-engine fighter. The quickest roll response and sharp high-speed turns. The fly-by-wire 25° angle-of-attack limiter cannot be overridden; it loses control authority at low speed. No thrust vectoring.',
    stats: { speed: 'Mach 2.05 (2,120 km/h)', roll: '~300°/s', tvc: 'None', stealth: 'Low (RCS ~1.2 m²)' },
  },
  f22: {
    origin: 'USA — Lockheed Martin / Boeing',
    desc: 'Air superiority fighter. Supercruise (~Mach 1.5 without afterburner), the highest thrust, and 2D (pitch) thrust vectoring for control up to 60° angle of attack. Stealth means enemy radars lock on very late.',
    stats: { roll: '~230°/s', stealth: 'Very high (RCS ~0.0001 m²)' },
  },
  su57: {
    origin: 'Russia — Sukhoi / UAC',
    desc: 'Super-maneuverable heavy fighter. 3D thrust vectoring (pitch + yaw + roll) gives control even at very low speed: it can perform the Pugachev Cobra and Kulbit (V key). The 30mm GSh-30-1 gun carries few rounds but hits hard.',
    stats: { roll: '~250°/s', stealth: 'Medium (RCS ~0.1–1 m²)' },
  },
  f18: {
    origin: 'USA — Boeing (McDonnell Douglas)',
    desc: 'Carrier-born multirole fighter. Its LEX (leading-edge extensions) give outstanding control at low speed and high angle of attack: it can point its nose even at ~40° AoA. In exchange it has high drag, weak acceleration and is limited to +7.5 G. Twin engines and a rugged airframe absorb more damage.',
    stats: { speed: 'Mach 1.8 (1,915 km/h)', roll: '~200°/s', tvc: 'None (~40° AoA with LEX)', stealth: 'Low-medium (RCS ~1 m²)' },
  },
  f35: {
    origin: 'USA — Lockheed Martin',
    desc: '5th-generation stealth multirole fighter. It carries its weapons internally and has the lowest radar signature after the F-22. The AN/APG-81 AESA radar and DAS/EOTS sensors give the longest lock range. Its single F135 engine is very powerful but transonic drag is high (Mach 1.6). The 25mm GAU-22/A gun is powerful but has very few rounds.',
    stats: { speed: 'Mach 1.6 (1,930 km/h)', roll: '~210°/s', tvc: 'None', stealth: 'Very high (RCS ~0.005 m²)' },
  },
  typhoon: {
    origin: 'Europe — Airbus / BAE Systems / Leonardo',
    desc: 'Canard-delta, relaxed-stability twin-engine fighter. Very high thrust-to-weight: unmatched in vertical climb and acceleration, with ~Mach 1.2 supercruise without afterburner. Long heat-seeking locks with the PIRATE IRST; the Meteor ramjet missile burns to the end, so it keeps its energy even at very long range. The 27mm Mauser gun hits hard.',
    stats: { roll: '~250°/s', tvc: 'None (canard-delta)', stealth: 'Medium (RCS ~0.5 m²)' },
  },
  f14: {
    origin: 'USA — Grumman',
    desc: 'Two-seat variable-sweep (swing-wing) fleet interceptor. The wings move automatically with speed: 20° at low speed for high lift and good turning, folding back to 68° at high speed for low drag and Mach 2.3 top speed. The AWG-9 radar and AIM-54 Phoenix give the longest reach, but the Phoenix is heavy and not very agile. Large airframe: big radar signature and slow roll rate, but sturdy at +7.5 G.',
    stats: { speed: 'Mach 2.34 (2,485 km/h)', roll: '~170°/s', tvc: 'None (variable sweep 20°–68°)', stealth: 'Very low (RCS ~15 m²)' },
  },
};

export function t(s, vars) {
  let r = lang === 'en' && EN[s] !== undefined ? EN[s] : s;
  if (vars) r = r.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '');
  return r;
}

export function acText(a, field) {
  const e = lang === 'en' && AC_EN[a.id];
  return (e && e[field]) || a[field];
}
export function acStat(a, key) {
  const e = lang === 'en' && AC_EN[a.id];
  return (e && e.stats && e.stats[key]) || a.stats[key];
}

const orig = new WeakMap();
export function applyDom(roots) {
  document.documentElement.lang = lang;
  document.title = t('FSim — Jet Savaş Simülatörü');
  for (const id of roots) {
    const el = document.getElementById(id);
    if (!el) continue;
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) {
      if (!orig.has(n)) orig.set(n, n.nodeValue);
      const src = orig.get(n), key = src.trim();
      if (!key || EN[key] === undefined) continue;
      n.nodeValue = src.replace(key, t(key));
    }
  }
}

export function setLang(l) { lang = l; }
