/**
 * The picker's emoji: a curated set, in categories, each with an English
 * and a Turkish name and search words. Data, not interface text — the
 * picker shows the name in the viewer's language (English for languages
 * without names here) and searches both.
 *
 * One line per emoji: `emoji|name, words…|ad, sözcükler…`.
 */

const SMILEYS = `
😀|grinning face, happy smile|sırıtan yüz, mutlu gülümseme
😃|big smile, happy|kocaman gülümseme, mutlu
😄|smiling eyes, happy laugh|gülen gözler, mutlu
😁|beaming face, grin|ışıldayan yüz, sırıtma
😆|squinting laugh, haha|gözü kapalı gülme, haha
😅|sweat smile, relief phew|terli gülümseme, ucuz atlattık
😂|tears of joy, lol laugh|gülmekten ağlama, kahkaha komik
🤣|rolling on the floor, rofl lol|yerlerde yuvarlanma, kahkaha komik
🙂|slight smile|hafif gülümseme
🙃|upside-down face, silly|ters yüz, saçma
😉|wink|göz kırpma
😊|blushing smile, happy shy|utangaç gülümseme, mutlu
😇|angel, innocent halo|melek, masum
🥰|face with hearts, love adore|kalpli yüz, aşk sevgi
😍|heart eyes, love|kalp gözler, aşk bayıldım
🤩|star-struck, wow|gözleri parlayan, vay hayran
😘|blowing a kiss, love|öpücük atma, aşk
😋|yum, tasty delicious|leziz, lezzetli nefis
😛|tongue out|dil çıkarma
😜|winking tongue, crazy|göz kırpıp dil çıkarma, çılgın
🤪|zany face, crazy goofy|çılgın yüz, deli
🤑|money face, rich|para gözlü, zengin
🤗|hug|sarılma, kucak
🤭|hand over mouth, oops giggle|eliyle ağzını kapatma, kıkırdama
🤫|shush, quiet secret|sus, sessiz sır
🤔|thinking, hmm|düşünen yüz, hımm
🫡|salute, yes sir|selam duruşu, emredersin
🤐|zipper mouth, secret|fermuarlı ağız, sır
🤨|raised eyebrow, suspicious|kalkık kaş, şüpheli
😐|neutral face, meh|ifadesiz yüz, eh
😑|expressionless|donuk yüz
😶|no mouth, silent|ağızsız yüz, sessiz
😏|smirk|sinsi gülüş
😒|unamused, annoyed|memnuniyetsiz, sıkkın
🙄|eye roll|göz devirme
😬|grimace, awkward|diş sıkma, garip
😌|relieved, calm|rahatlamış, huzurlu
😔|pensive, sad|dalgın, üzgün
😪|sleepy|uykulu
😴|sleeping, zzz|uyuyan, uyku
😷|medical mask, sick|maskeli, hasta
🤒|thermometer, sick fever|ateşli, hasta
🤕|head bandage, hurt|başı sargılı, yaralı
🤢|nauseated, disgust|mide bulantısı, iğrenme
🤮|vomiting, sick|kusan, iğrenç
🤧|sneezing, tissue|hapşıran, mendil
🥵|hot face, heat|sıcaklayan, sıcak
🥶|cold face, freezing|donan, soğuk
🥴|woozy, drunk|sersem, sarhoş
😵|dizzy, knocked out|başı dönen, sersemlemiş
🤯|mind blown, exploding|aklı uçan, patlayan kafa
🤠|cowboy|kovboy
🥳|partying, celebrate birthday|parti yapan, kutlama doğum günü
😎|cool, sunglasses|havalı, güneş gözlüğü
🤓|nerd, glasses|inek, gözlük
🧐|monocle, inspect|tek gözlük, inceleme
😕|confused|kafası karışık
😟|worried|endişeli
🙁|slight frown, sad|hafif üzgün
😮|open mouth, wow surprised|ağzı açık, şaşkın vay
😲|astonished, shocked|hayret, şok
😳|flushed, embarrassed|kızarmış, utanmış
🥺|pleading, puppy eyes|yalvaran, lütfen
😨|fearful, scared|korkmuş
😰|anxious sweat|endişeyle terleyen
😥|sad but relieved|üzgün ama rahatlamış
😢|crying, sad tear|ağlayan, üzgün gözyaşı
😭|sobbing, cry loud|hüngür hüngür ağlama, üzgün
😱|screaming in fear, shock|çığlık atan, korku
😖|confounded|perişan
😣|persevering, struggle|sabreden, zorlanan
😞|disappointed|hayal kırıklığı
😩|weary, tired|bitkin, yorgun
😫|tired face, exhausted|yorgun yüz, tükenmiş
🥱|yawning, bored|esneyen, sıkılmış
😤|huffing, triumph|burnundan soluyan
😡|angry, rage mad|kızgın, öfkeli sinirli
🤬|swearing, cursing|küfreden, sinirli
😈|smiling devil, evil|gülen şeytan, kötü
👿|angry devil|kızgın şeytan
💀|skull, dead|kurukafa, öldüm
☠️|skull and crossbones, danger|kurukafa ve kemikler, tehlike
💩|poop|kaka
🤡|clown|palyaço
👻|ghost, boo|hayalet, böö
👽|alien|uzaylı
👾|alien monster, game|uzaylı canavar, oyun
🤖|robot, bot|robot, bot
😺|grinning cat|sırıtan kedi
😹|cat tears of joy|gülmekten ağlayan kedi
😻|cat heart eyes|kalp gözlü kedi
🙀|weary cat, shock|şaşkın kedi
😿|crying cat|ağlayan kedi
🙈|see no evil, monkey|görmedim, maymun
🙉|hear no evil, monkey|duymadım, maymun
🙊|speak no evil, monkey|söylemedim, maymun
`;

const PEOPLE = `
👋|wave, hello hi bye|el sallama, selam merhaba hoşça kal
🤚|raised back of hand|elin tersi
✋|raised hand, stop high five|kalkmış el, dur
🖖|vulcan salute|vulkan selamı
👌|ok hand, perfect|tamam işareti, mükemmel
🤌|pinched fingers, chef|parmak büzme, şahane
🤏|pinch, small|çimdik, azıcık
✌️|victory, peace|zafer, barış
🤞|fingers crossed, luck|parmak çaprazlama, şans
🤟|love-you gesture|seni seviyorum işareti
🤘|rock on, horns|rock işareti, metal
🤙|call me, shaka|ara beni
👈|point left|solu gösterme
👉|point right|sağı gösterme
👆|point up|yukarıyı gösterme
👇|point down|aşağıyı gösterme
☝️|index up, one|işaret parmağı, bir
👍|thumbs up, yes like good|beğendim, evet iyi onay
👎|thumbs down, no dislike|beğenmedim, hayır kötü
✊|raised fist|kalkmış yumruk
👊|fist bump, punch|yumruk
🤛|left fist bump|sola yumruk
🤜|right fist bump|sağa yumruk
👏|clap, applause bravo|alkış, bravo tebrik
🙌|raising hands, hooray|eller havaya, yaşasın
🫶|heart hands, love|elle kalp, sevgi
👐|open hands|açık eller
🤲|palms up, pray|avuç açma, dua
🤝|handshake, deal|el sıkışma, anlaştık
🙏|folded hands, please thanks pray|kavuşmuş eller, lütfen teşekkür dua
✍️|writing hand|yazan el
💅|nail polish|oje
🤳|selfie|özçekim, selfie
💪|muscle, strong|kas, güçlü
🧠|brain, smart|beyin, akıl
👀|eyes, look|gözler, bak
👁️|eye|göz
👄|mouth, lips|ağız, dudak
🦷|tooth|diş
👂|ear, listen|kulak, dinle
👃|nose|burun
👶|baby|bebek
🧒|child|çocuk
👦|boy|erkek çocuk
👧|girl|kız çocuk
🧑|person|kişi, insan
👨|man|adam, erkek
👩|woman|kadın
🧓|older person|yaşlı kişi
👴|old man, grandpa|yaşlı adam, dede
👵|old woman, grandma|yaşlı kadın, nine
🙋|raising hand, question|el kaldıran, soru
🤦|facepalm|eliyle yüzünü kapatma, yok artık
🤷|shrug, dunno|omuz silkme, bilmem
🙇|bow, sorry|eğilen, özür
💁|tipping hand, info|bilgi veren
🙅|no gesture|hayır işareti
🙆|ok gesture|tamam işareti yapan
🧑‍💻|technologist, coder developer|yazılımcı, kodlama bilgisayar
🕵️|detective, spy|dedektif, casus
👮|police|polis
👷|construction worker|inşaat işçisi
🧙|mage, wizard|büyücü, sihirbaz
🧛|vampire|vampir
🧟|zombie|zombi
🧚|fairy|peri
🥷|ninja|ninja
🦸|superhero|süper kahraman
🦹|supervillain|süper kötü
🎅|santa, christmas|noel baba
💃|dancing woman|dans eden kadın
🕺|dancing man|dans eden adam
🏃|running|koşan
🚶|walking|yürüyen
🧘|meditation, yoga|meditasyon, yoga
👯|people partying|eğlenenler
👫|couple|çift
👨‍👩‍👧|family|aile
👥|people, group|kişiler, grup
🗣️|speaking, talk|konuşan, ses
👑|crown, king queen|taç, kral kraliçe
`;

const HEARTS = `
❤️|red heart, love|kırmızı kalp, aşk sevgi
🧡|orange heart|turuncu kalp
💛|yellow heart|sarı kalp
💚|green heart|yeşil kalp
💙|blue heart|mavi kalp
💜|purple heart|mor kalp
🖤|black heart|siyah kalp
🤍|white heart|beyaz kalp
🤎|brown heart|kahverengi kalp
💔|broken heart|kırık kalp
❤️‍🔥|heart on fire|yanan kalp
💕|two hearts|iki kalp
💖|sparkling heart|parlayan kalp
💗|growing heart|büyüyen kalp
💘|heart with arrow, cupid|oklu kalp, aşk
💝|heart with ribbon, gift|kurdeleli kalp, hediye
💋|kiss mark|öpücük izi
💯|hundred points, perfect|yüz puan, tam
💢|anger symbol|öfke işareti
💥|collision, boom|çarpışma, bum patlama
💫|dizzy star|baş dönmesi, yıldız
💦|sweat drops, splash|ter damlaları, su
💨|dash, fast|hızla kaçma, rüzgâr
💤|zzz, sleep|zzz, uyku
💬|speech balloon, chat|konuşma balonu, sohbet
💭|thought balloon|düşünce balonu
✅|check mark, yes done|onay işareti, tamam evet bitti
☑️|ticked box|işaretli kutu
✔️|heavy check|tik, doğru
❌|cross, no wrong|çarpı, hayır yanlış
❎|cross button|çarpı düğmesi
❓|question mark|soru işareti
❔|white question mark|beyaz soru işareti
❗|exclamation mark, important|ünlem, önemli
‼️|double exclamation|çift ünlem
⚠️|warning, caution|uyarı, dikkat
🚫|prohibited, no|yasak, hayır
⛔|no entry|girilmez
🔞|adults only, 18|18 yaş sınırı
♻️|recycle|geri dönüşüm
🔴|red circle|kırmızı daire
🟠|orange circle|turuncu daire
🟡|yellow circle|sarı daire
🟢|green circle|yeşil daire
🔵|blue circle|mavi daire
🟣|purple circle|mor daire
⚫|black circle|siyah daire
⚪|white circle|beyaz daire
➕|plus, add|artı, ekle
➖|minus|eksi
➡️|right arrow|sağ ok
⬅️|left arrow|sol ok
⬆️|up arrow|yukarı ok
⬇️|down arrow|aşağı ok
🔄|refresh, sync|yenile, döngü
🆕|new|yeni
🆗|ok button|tamam düğmesi
🆒|cool button|havalı
🔝|top|en üst
♾️|infinity|sonsuz
`;

const NATURE = `
🐶|dog, puppy|köpek
🐱|cat, kitten|kedi
🐭|mouse|fare
🐹|hamster|hamster
🐰|rabbit, bunny|tavşan
🦊|fox|tilki
🐻|bear|ayı
🐼|panda|panda
🐨|koala|koala
🐯|tiger|kaplan
🦁|lion|aslan
🐮|cow|inek
🐷|pig|domuz
🐸|frog|kurbağa
🐵|monkey|maymun
🐔|chicken|tavuk
🐧|penguin|penguen
🐦|bird|kuş
🐤|chick|civciv
🦆|duck|ördek
🦅|eagle|kartal
🦉|owl|baykuş
🦇|bat|yarasa
🐺|wolf|kurt
🐗|boar|yaban domuzu
🐴|horse|at
🦄|unicorn|tek boynuzlu at
🐝|bee|arı
🐛|bug, caterpillar|böcek, tırtıl hata
🦋|butterfly|kelebek
🐌|snail, slow|salyangoz, yavaş
🐞|ladybug|uğur böceği
🐜|ant|karınca
🕷️|spider|örümcek
🐢|turtle, slow|kaplumbağa, yavaş
🐍|snake|yılan
🦎|lizard|kertenkele
🐙|octopus|ahtapot
🦀|crab|yengeç
🐠|tropical fish|balık
🐬|dolphin|yunus
🐳|whale|balina
🦈|shark|köpek balığı
🐊|crocodile|timsah
🐘|elephant|fil
🐪|camel|deve
🐑|sheep|koyun
🐐|goat|keçi
🦔|hedgehog|kirpi
🐾|paw prints|pati izleri
🐉|dragon|ejderha
🌵|cactus|kaktüs
🎄|christmas tree|yılbaşı ağacı
🌲|evergreen, tree|çam, ağaç
🌳|tree|ağaç
🌴|palm tree|palmiye
🌱|seedling, sprout|filiz
🍀|four-leaf clover, luck|dört yapraklı yonca, şans
🍁|maple leaf, autumn|akçaağaç yaprağı, sonbahar
🌹|rose|gül
🌷|tulip|lale
🌸|cherry blossom|kiraz çiçeği
🌻|sunflower|ayçiçeği
💐|bouquet, flowers|çiçek buketi
🍄|mushroom|mantar
🌍|earth, world|dünya
🌙|crescent moon, night|hilal, ay gece
🌚|new moon face|yeni ay yüzü
🌝|full moon face|dolunay yüzü
☀️|sun, sunny|güneş
⭐|star|yıldız
🌟|glowing star|parlayan yıldız
✨|sparkles, magic|pırıltı, sihir
⚡|lightning, fast|şimşek, hızlı elektrik
🔥|fire, lit hot|ateş, alev yanıyor
🌈|rainbow|gökkuşağı
☁️|cloud|bulut
🌧️|rain|yağmur
⛈️|storm|fırtına
❄️|snowflake, cold|kar tanesi, soğuk
☃️|snowman|kardan adam
🌊|wave, sea|dalga, deniz
💧|droplet, water|damla, su
`;

const FOOD = `
🍏|green apple|yeşil elma
🍎|red apple|kırmızı elma
🍐|pear|armut
🍊|orange|portakal
🍋|lemon|limon
🍌|banana|muz
🍉|watermelon|karpuz
🍇|grapes|üzüm
🍓|strawberry|çilek
🍒|cherries|kiraz
🍑|peach|şeftali
🍍|pineapple|ananas
🥝|kiwi|kivi
🍅|tomato|domates
🥑|avocado|avokado
🍆|eggplant|patlıcan
🥔|potato|patates
🥕|carrot|havuç
🌽|corn|mısır
🌶️|hot pepper, spicy|acı biber
🥒|cucumber|salatalık
🧄|garlic|sarımsak
🧅|onion|soğan
🍞|bread|ekmek
🥐|croissant|kruvasan
🥨|pretzel|simit, tuzlu kraker
🧀|cheese|peynir
🥚|egg|yumurta
🍳|cooking, breakfast|yemek yapma, kahvaltı sahanda yumurta
🥞|pancakes|krep, pankek
🥓|bacon|pastırma
🍔|burger|hamburger
🍟|fries|patates kızartması
🍕|pizza|pizza
🌭|hot dog|sosisli
🥪|sandwich|sandviç
🌮|taco|tako
🥙|kebab, wrap|dürüm, kebap döner
🥗|salad|salata
🍝|spaghetti, pasta|makarna
🍜|ramen, noodles|erişte, çorba
🍣|sushi|suşi
🍿|popcorn, movie|patlamış mısır, film
🍦|ice cream|dondurma
🍩|donut|donut
🍪|cookie|kurabiye
🎂|birthday cake|doğum günü pastası
🍰|cake|pasta dilimi
🍫|chocolate|çikolata
🍬|candy|şeker
🍯|honey|bal
☕|coffee, tea hot drink|kahve, sıcak içecek
🍵|tea|çay
🥤|soft drink, cola|gazoz, kola
🧋|bubble tea|boba çayı
🍺|beer|bira
🍻|cheers, beers|şerefe, bira
🥂|clinking glasses, cheers|kadeh tokuşturma, şerefe
🍷|wine|şarap
🍸|cocktail|kokteyl
🍹|tropical drink|tropik içecek
🧊|ice|buz
🍽️|plate, dinner|tabak, yemek
`;

const ACTIVITY = `
🎮|video game, controller gaming|video oyunu, oyun kolu
🕹️|joystick, arcade|joystick, atari
🎲|dice, game luck|zar, oyun şans
🧩|puzzle|yapboz, bulmaca
♟️|chess|satranç
🃏|joker, cards|joker, kâğıt
🎯|bullseye, target|tam isabet, hedef
🎳|bowling|bovling
⚽|football, soccer|futbol, top
🏀|basketball|basketbol
🏈|american football|amerikan futbolu
⚾|baseball|beyzbol
🎾|tennis|tenis
🏐|volleyball|voleybol
🏓|ping pong|masa tenisi
🏸|badminton|badminton
🥊|boxing glove|boks eldiveni
🥋|martial arts|dövüş sanatları
⛳|golf|golf
🎣|fishing|balık tutma
🎿|ski|kayak
🏂|snowboard|snowboard
🏋️|weightlifting, gym|halter, spor salonu
🚴|cycling|bisiklet süren
🏊|swimming|yüzen
🏆|trophy, win|kupa, kazandı şampiyon
🥇|gold medal, first|altın madalya, birinci
🥈|silver medal, second|gümüş madalya, ikinci
🥉|bronze medal, third|bronz madalya, üçüncü
🏅|medal|madalya
🎉|party popper, tada congrats|konfeti, tebrikler parti
🎊|confetti ball|konfeti topu
🎈|balloon|balon
🎁|gift, present|hediye
🎀|ribbon|kurdele
🎃|jack-o-lantern, halloween|cadılar bayramı, balkabağı
🎆|fireworks|havai fişek
🧨|firecracker|çatapat
🎵|musical note, song|nota, müzik şarkı
🎶|musical notes, song|notalar, müzik
🎤|microphone, sing|mikrofon, şarkı söyle
🎧|headphones, listen|kulaklık, müzik dinle
🎸|guitar|gitar
🎹|piano, keyboard|piyano
🥁|drum|davul
🎺|trumpet|trompet
🎻|violin|keman
🎬|clapper, movie|klaket, film
🎥|movie camera|film kamerası
🍿|popcorn, watch|patlamış mısır, izle
🎨|art, paint|sanat, resim palet
🎭|theater, masks|tiyatro, maske
🎫|ticket|bilet
🎪|circus|sirk
🎰|slot machine|slot makinesi
`;

const OBJECTS = `
📱|phone, mobile|telefon, cep
💻|laptop, computer|dizüstü bilgisayar
🖥️|desktop computer|masaüstü bilgisayar
⌨️|keyboard|klavye
🖱️|computer mouse|bilgisayar faresi
💾|floppy disk, save|disket, kaydet
📷|camera, photo|fotoğraf makinesi
📺|television|televizyon
🔊|loud speaker, volume|hoparlör, ses
🔇|muted speaker|sesi kapalı
🔔|bell, notification|zil, bildirim
🔕|bell off, mute|bildirim kapalı
📢|loudspeaker, announce|duyuru, hoparlör
⏰|alarm clock, time|çalar saat, zaman
⌛|hourglass, wait|kum saati, bekle
⏳|hourglass running, wait|akan kum saati, bekle
🔋|battery|pil
🔌|plug|fiş
💡|light bulb, idea|ampul, fikir
🔦|flashlight|el feneri
🕯️|candle|mum
🔧|wrench, fix|anahtar, tamir
🔨|hammer|çekiç
🛠️|tools, build|aletler, tamir
⚙️|gear, settings|dişli, ayarlar
🧲|magnet|mıknatıs
🔫|water pistol|su tabancası
💣|bomb|bomba
⚔️|crossed swords, fight|çapraz kılıçlar, savaş
🛡️|shield|kalkan
🏹|bow and arrow|ok ve yay
🔮|crystal ball|kristal küre
🪄|magic wand|sihirli değnek
💎|gem, diamond|elmas, mücevher
💰|money bag|para çantası
💵|banknote, money|para, dolar
🪙|coin|madeni para
💳|credit card|kredi kartı
🛒|shopping cart|alışveriş arabası
✉️|envelope, mail|zarf, posta
📦|package, box|paket, kutu
📅|calendar, date|takvim, tarih
📌|pushpin, pin|raptiye, sabitle
📍|round pin, location|konum
📎|paperclip|ataş
✂️|scissors|makas
📝|memo, note write|not, yaz
📚|books, study|kitaplar, ders
📖|open book, read|açık kitap, oku
🔍|search, magnifier|ara, büyüteç
🔒|locked|kilitli
🔓|unlocked|açık kilit
🔑|key|anahtar
🗑️|wastebasket, delete|çöp kutusu, sil
🚪|door|kapı
🛏️|bed|yatak
🚽|toilet|tuvalet
🧻|toilet paper|tuvalet kâğıdı
🎒|backpack, school|sırt çantası, okul
👓|glasses|gözlük
👕|t-shirt|tişört
👟|sneaker|spor ayakkabı
🧢|cap|şapka
💊|pill|hap, ilaç
🧪|test tube, experiment|deney tüpü
📈|chart up, growth|yükselen grafik
📉|chart down|düşen grafik
🧾|receipt|fiş, fatura
`;

const PLACES = `
🚗|car|araba
🚕|taxi|taksi
🚌|bus|otobüs
🏎️|racing car|yarış arabası
🚓|police car|polis arabası
🚑|ambulance|ambulans
🚒|fire engine|itfaiye
🚚|truck|kamyon
🚜|tractor|traktör
🏍️|motorcycle|motosiklet
🚲|bicycle|bisiklet
🛴|scooter|skuter
🚂|locomotive, train|lokomotif, tren
🚇|metro|metro
✈️|airplane, travel|uçak, seyahat
🚁|helicopter|helikopter
🚀|rocket, launch|roket, fırlatma
🛸|flying saucer, ufo|uçan daire, ufo
⛵|sailboat|yelkenli
🚢|ship|gemi
⚓|anchor|çapa
🚦|traffic light|trafik ışığı
🗺️|map|harita
🏔️|mountain|dağ
🌋|volcano|yanardağ
🏕️|camping|kamp
🏖️|beach, holiday|plaj, tatil
🏝️|desert island|ıssız ada
🏠|house, home|ev
🏢|office|ofis
🏫|school|okul
🏥|hospital|hastane
🏰|castle|kale
🕌|mosque|cami
🗼|tower|kule
🗽|statue of liberty|özgürlük heykeli
🎡|ferris wheel|dönme dolap
🎢|roller coaster|hız treni
🌃|night, stars city|yıldızlı gece, şehir
🌅|sunrise|gün doğumu
🌌|milky way, space|samanyolu, uzay
🏁|chequered flag, finish|damalı bayrak, bitiş
🚩|red flag|kırmızı bayrak
🏳️|white flag, surrender|beyaz bayrak, pes
🏴‍☠️|pirate flag|korsan bayrağı
🏳️‍🌈|rainbow flag|gökkuşağı bayrağı
🇹🇷|flag of Turkey|Türkiye bayrağı
🇦🇿|flag of Azerbaijan|Azerbaycan bayrağı
🇬🇧|flag of the United Kingdom|Birleşik Krallık bayrağı
🇺🇸|flag of the United States|ABD bayrağı
🇩🇪|flag of Germany|Almanya bayrağı
🇫🇷|flag of France|Fransa bayrağı
🇪🇸|flag of Spain|İspanya bayrağı
🇮🇹|flag of Italy|İtalya bayrağı
🇳🇱|flag of the Netherlands|Hollanda bayrağı
🇺🇦|flag of Ukraine|Ukrayna bayrağı
🇪🇺|flag of Europe|Avrupa bayrağı
🇯🇵|flag of Japan|Japonya bayrağı
🇰🇷|flag of South Korea|Güney Kore bayrağı
🇧🇷|flag of Brazil|Brezilya bayrağı
`;

export type EmojiCategory = 'smileys' | 'people' | 'symbols' | 'nature' | 'food' | 'activity' | 'objects' | 'places';

export interface EmojiEntry {
  emoji: string;
  en: string;
  tr: string;
  /** Folded words of both languages. */
  words: string[];
}

/** Case and accents out of the way, in both alphabets: "GÜLEN", "gülen" and "gulen" are one. */
export function foldEmojiQuery(text: string): string {
  return text
    .replace(/[İIı]/g, 'i')
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '');
}

function parse(source: string, seen: Set<string>): EmojiEntry[] {
  const out: EmojiEntry[] = [];
  for (const line of source.trim().split('\n')) {
    const [emoji, en, tr] = line.split('|') as [string, string, string];
    if (seen.has(emoji)) continue;
    seen.add(emoji);
    out.push({
      emoji,
      en: en.split(',')[0]!,
      tr: tr.split(',')[0]!,
      words: foldEmojiQuery(`${en} ${tr}`).split(/[\s,]+/).filter(Boolean),
    });
  }
  return out;
}

const seen = new Set<string>();

export const EMOJI_CATEGORIES: ReadonlyArray<{ id: EmojiCategory; emoji: EmojiEntry[] }> = [
  { id: 'smileys', emoji: parse(SMILEYS, seen) },
  { id: 'people', emoji: parse(PEOPLE, seen) },
  { id: 'symbols', emoji: parse(HEARTS, seen) },
  { id: 'nature', emoji: parse(NATURE, seen) },
  { id: 'food', emoji: parse(FOOD, seen) },
  { id: 'activity', emoji: parse(ACTIVITY, seen) },
  { id: 'objects', emoji: parse(OBJECTS, seen) },
  { id: 'places', emoji: parse(PLACES, seen) },
];

const ALL = EMOJI_CATEGORIES.flatMap((category) => category.emoji);
const BY_EMOJI = new Map(ALL.map((entry) => [entry.emoji, entry]));

/** The name in the viewer's language; the character itself when it is not in the set. */
export function emojiName(emoji: string, locale: string): string {
  const entry = BY_EMOJI.get(emoji);
  if (!entry) return emoji;
  return locale === 'tr' ? entry.tr : entry.en;
}

/** Every word typed must start some word of the emoji; whole-word matches come first. */
export function searchEmoji(query: string, limit = 90): EmojiEntry[] {
  const terms = foldEmojiQuery(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [];
  const exact: EmojiEntry[] = [];
  const partial: EmojiEntry[] = [];
  for (const entry of ALL) {
    if (!terms.every((term) => entry.words.some((word) => word.startsWith(term)))) continue;
    (terms.every((term) => entry.words.includes(term)) ? exact : partial).push(entry);
  }
  return [...exact, ...partial].slice(0, limit);
}
