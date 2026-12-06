import type { Book, NarrationTone, NarratorVoice } from "../types/book";

export const NARRATOR_VOICES: NarratorVoice[] = [
  {
    id: "Charon",
    name: "Kerem",
    role: "Klasik Erkek Seslendirme",
    description: "Derin, dingin ve uzun roman okumalarına uygun sıcak bas ton.",
  },
  {
    id: "Fenrir",
    name: "Emre",
    role: "Dramatik Erkek Anlatıcı",
    description: "Duygusal geçişleri ve diyalogları güçlü vurgulayan gür ses.",
  },
  {
    id: "Puck",
    name: "Deniz",
    role: "Samimi Erkek Hikâyeci",
    description: "Akıcı, sıcak ve sohbet tadında öykü anlatımı.",
  },
];

export const NARRATION_TONES: NarrationTone[] = [
  {
    id: "literary",
    label: "Sakin Roman",
    stylePrompt:
      "Warm, deep, unhurried male Turkish literary audiobook narrator with natural breathing and refined diction",
  },
  {
    id: "dramatic",
    label: "Dramatik",
    stylePrompt:
      "Expressive theatrical male Turkish storyteller with rich baritone resonance, vivid pacing, and clear emotional contrast",
  },
  {
    id: "bedtime",
    label: "Gece Okuması",
    stylePrompt:
      "Soft, soothing, calm late-night male Turkish audiobook narrator, gentle low-key baritone cadence and warm clarity",
  },
  {
    id: "documentary",
    label: "Duru ve Net",
    stylePrompt:
      "Clear, composed, articulate male Turkish documentary narrator, steady rhythm and crisp pronunciation",
  },
];

export const CURATED_BOOKS: Book[] = [
  {
    id: "kasagi-omer-seyfettin",
    title: "Kaşağı",
    author: "Ömer Seyfettin",
    year: "1919",
    category: "Türk Edebiyatı",
    description:
      "Anadolu’da bir çiftlik avlusunda iki kardeşin çocukluk anıları, masum bir merak ve ömür boyu taşınan vicdan muhasebesi üzerine klasik öykü.",
    coverImage: "/src/assets/images/cover_kasagi_1796483421224.jpg",
    coverAccent: "#5C4738",
    addedAt: 1700000001000,
    chapters: [
      {
        id: "kasagi-1",
        title: "01. Ahırın Avlusu ve Sabahlar",
        paragraphs: [
          "Ahırın avlusunda oynarken aşağıda, gümüş söğütler altında görünmeyen derenin hüzünlü şırıltısını işitirdik. Evimiz iç çitin büyük kestane ağaçları arkasında kaybolmuş gibiydi. Annem İstanbul’a gittiği için benden bir yaş küçük olan kardeşim Hasan’la artık Dadaruh’un yanından hiç ayrılmıyorduk.",
          "Bu, babamın seyisi, yaşlı bir adamdı. Sabahleyin erkenden ahıra koşuyorduk. En sevdiğimiz şey atlardı. Dadaruh’la birlikte onları suya götürmek, çıplak sırtlarına binmek ne doyulmaz bir zevkti. Hasan korkar, yalnız binemezdi. Dadaruh onu kendi önüne alırdı. Torbalara arpa koymak, yemliklere ot doldurmak, gübreleri kaldırmak eğlenceli bir oyundan ziyade bizim hoşumuza gidiyordu.",
          "Hele tımar! Bu en zevkli şeydi. Dadaruh eline kaşağıyı alıp işe başladı mı tıkı tıkı, tıpkı bir saat gibi düzenli bir ses çıkarırdı. Ben yerimde duramaz, benim de yapacağım diye tuttururdum. O vakit Dadaruh beni Tosun’un sırtına koyar, elime kaşağıyı verir, hadi yap bakalım derdi.",
          "Bu demir aleti hayvanın üstüne sürter, ama o ahenkli tıkırtıyı çıkaramazdım. Boyum atın karnına bile varmıyordu ki! Yine de güneşin avluya vurduğu o serin sabahlarda, atların sıcak kokusu ve derenin sesi arasında bütün dünya bana uçsuz bucaksız bir bahçe gibi görünürdü.",
        ],
      },
      {
        id: "kasagi-2",
        title: "02. Sarı Kaşağı ve Küçük Bir Yalan",
        paragraphs: [
          "Bir sabah babamın İstanbul’dan getirdiği yeni, parlak sarı kaşağıyı çeşmenin yalağı yanında buldum. Dadaruh içeride atların yemlerini hazırlıyordu. Merakıma yenildim; Tosun’un yanına yaklaştım, ayağımın ucuna basarak sırtına uzandım. Fakat at huysuzlandı, bir adım geri çekildi. Öfkelenip kaşağıyı yalağın taş kenarına vurdum.",
          "Taşın sert kenarı ince dişleri eğip bükünce içime ansızın soğuk bir ürperti düştü. Kaşağıyı olduğu gibi yalağın içine bırakıp hızlı adımlarla avludan uzaklaştım. Öğleye doğru babam gür sesiyle avluyu çınlattığında, dizlerimin bağı çözüldü.",
          "Babam kaşağıyı kim kırdı diye sorduğunda, korkunun gölgesi dilime bağlandı. Hiç düşünmeden, titreyen bir sesle Hasan’ın adını söyledim. Hasan şaşkın gözlerle yüzüme baktı, uzun süre tek kelime edemedi. Onun o sessiz, incinmiş bakışı avlunun bütün güneşini bir anda söndürmüş gibiydi.",
          "O günden sonra Hasan ahıra girmekten yasaklandı. Ben tek başıma dolaşırken artık ne söğütlerin gölgesi eski serinliğini veriyordu ne de atların kişnemesi beni sevindiriyordu. Göğsümde adını koyamadığım ağır bir taşla dolaşıp durdum.",
        ],
      },
      {
        id: "kasagi-3",
        title: "03. Geç Gelen İtiraf",
        paragraphs: [
          "Ertesi yıl ilkbahar geç geldi. Çiftliğe yağmurla birlikte bir sessizlik çöktü. Hasan ateşler içinde yatağa düştüğünde, evin odalarında ayak uçlarına basarak yürümeye başladık. Her akşam pencerenin önüne oturup, iyileşir iyileşmez ona gerçeği söyleyeceğime dair kendi kendime sözler veriyordum.",
          "Bir gece yarısı annemin hıçkırıklarıyla uyandım. Dışarıda rüzgâr kestane dallarını hışırdatıyor, uzaklardan derenin sesi geliyordu. Hasan’ın yanına koştum ama artık söyleyebileceğim hiçbir söz onu geri getiremezdi. O gece, çocuk kalbimin taşıyamayacağı kadar büyük bir pişmanlıkla sabaha kadar ağladım.",
          "Yıllar geçti, çiftlikten çok uzaklara taşındım, başka şehirler ve başka mevsimler gördüm. Yine de ne zaman bahar rüzgârı bir söğüt dalını sallasa ya da bir çeşmenin taşı güneşle parıldasa, Hasan’ın o sessiz ve kırgın bakışı gözlerimin önüne gelir.",
        ],
      },
    ],
  },
  {
    id: "donusum-franz-kafka",
    title: "Dönüşüm",
    author: "Franz Kafka",
    year: "1915",
    category: "Dünya Klasikleri",
    description:
      "Gregor Samsa’nın bir sabah kendini bambaşka bir varlığa dönüşmüş hâlde bulmasıyla başlayan, aile bağları ve yabancılaşma üzerine unutulmaz anlatı.",
    coverImage: "/src/assets/images/cover_donusum_1796483421627.jpg",
    coverAccent: "#2F3A40",
    addedAt: 1700000002000,
    chapters: [
      {
        id: "donusum-1",
        title: "01. Huzursuz Bir Sabah",
        paragraphs: [
          "Gregor Samsa bir sabah bunaltıcı düşlerden uyandığında, kendini yatağında dev bir böceğe dönüşmüş olarak buldu. Zırh gibi sertleşmiş sırtının üstünde yatıyor, başını biraz kaldırdığında, yay biçimindeki sert çizgilerle bölünmüş kahverengi, kubbemsi karnını görüyordu. Yorgan neredeyse tamamen kaymak üzereydi.",
          "Bana ne oldu böyle diye düşündü. Bu bir düş değildi. Odası, biraz küçük olsa da bildik bir insan odasıydı; dört duvarının arasında sessizce uzanıyordu. Kumaş örneklerinin serili olduğu masanın üstünde, kısa süre önce bir dergiden kesip yaldızlı güzel bir çerçeveye yerleştirdiği resim asılıydı.",
          "Gregor’un bakışları pencereye kaydı; kasvetli hava, çinko pencere pervazına çarpan yağmur damlalarının sesi içini derin bir hüzünle doldurdu. Biraz daha uyusam da bütün bu saçmalıkları unutsam diye geçirdi aklından. Fakat buna imkân yoktu; çünkü sağ yanına yatmaya alışıktı ve şimdiki hâliyle o yana dönemiyordu.",
          "Ne yorucu bir meslek seçmişim dedi kendi kendine. Gün aşırı yollarda olmak! İş merkezindeki çalışmalardan çok daha sinir bozucu bu seyahatler: tren aktarmalarının telaşı, düzensiz ve kötü yemekler, sürekli değişen ama asla dostluğa dönüşmeyen yüzler.",
        ],
      },
      {
        id: "donusum-2",
        title: "02. Kapının Ardındaki Sesler",
        paragraphs: [
          "Saat yediye çeyrek kala başucundaki kapı hafifçe vuruldu. Gregor diye seslendi bir ses; bu annesiydi. Saat yediye çeyrek var, yola çıkmayacak mısın? Ne yumuşak bir sesti bu! Gregor karşılık verirken kendi sesini duyunca irkildi; o eski sesiydi elbette, ama derinden gelen, bastırılamayan acılı bir cızırtı kelimelerin netliğini bozuyordu.",
          "Evet anneciğim, şimdi kalkıyorum diyebildi kısa tutarak. Ahşap kapı aradan sesin değişimini tam geçirmemiş olmalıydı ki annesi bu kısa yanıtla yetinip ayaklarını sürüyerek uzaklaştı. Fakat bu küçük konuşma yüzünden evin diğer sakinleri de Gregor’un hâlâ evde olduğunu fark etmişti.",
          "Kısa süre sonra yan kapılardan birine babası usulca ama yumruğuyla vurdu. Gregor, Gregor, ne oluyor? Öteki kapıdan ise kız kardeşi Grete fısıldar gibi seslendi: Gregor, iyi değil misin? Bir şeye ihtiyacın var mı? Her iki yöne de hazırım diye karşılık verdi; kelimeleri özenle seçip aralarına uzun duraksamalar koyarak sesindeki garipliği gizlemeye çalışıyordu.",
        ],
      },
      {
        id: "donusum-3",
        title: "03. Sessiz Pencere Nöbeti",
        paragraphs: [
          "Günler geçtikçe Gregor odasının alaca karanlığına alıştı. En büyük avuntusu, pencerenin önündeki koltuğa tırmanıp başını pervaza dayamak ve dışarıdaki hastanenin gri taş cephesini seyretmekti. Eskiden o sokağa baktığında hissettiği özgürlük duygusunu şimdi puslu bir anı gibi hatırlıyordu.",
          "Akşamları oturma odasından gelen lamba ışığı kapının altından ince bir şerit hâlinde sızardı. Ailesinin alçak sesle yaptığı konuşmaları dinler, onların yorgunluğunu ve kaygısını her hecede hissederdi. Artık kimseye yük olmamaktan başka bir dileği kalmamıştı.",
          "Bir akşam Grete kemanını çalmaya başladığında, müziğin sıcak dalgaları kapalı kapıları aşarak Gregor’un odasına doldu. Kendi kendine, müzik böylesine derinden etkileyebiliyorsa insan nasıl tamamen yabancılaşmış sayılabilir diye düşündü.",
        ],
      },
    ],
  },
  {
    id: "bahis-anton-cehov",
    title: "Bahis",
    author: "Anton Çehov",
    year: "1889",
    category: "Klasik Öykü",
    description:
      "Karanlık bir sonbahar gecesinde özgürlük, bilgi ve insan ruhunun sınırları üzerine girilen on beş yıllık sıra dışı bir iddianın hikâyesi.",
    coverImage: "/src/assets/images/cover_bahis_1796483421648.jpg",
    coverAccent: "#1F2A44",
    addedAt: 1700000003000,
    chapters: [
      {
        id: "bahis-1",
        title: "01. Sonbahar Gecesindeki Tartışma",
        paragraphs: [
          "Karanlık bir sonbahar gecesiydi. Yaşlı bankacı çalışma odasında bir köşeden ötekine gidip geliyor, on beş yıl önce yine bir sonbaharda verdiği o ziyafeti anımsıyordu. O gece davette pek çok zeki insan bulunmuş, sohbet uzadıkça ilginç konulara kaymıştı.",
          "Konuklar arasında yirmi beş yaşlarında genç bir hukukçu vardı. Ömür boyu hapis mi yoksa kısa bir son mu daha ağırdır sorusu ortaya atıldığında, genç adam gözlerinde kararlı bir parıltıyla yaşamanın her koşulda hiç yaşamamaktan üstün olduğunu savunmuştu.",
          "Bunun üzerine o zamanlar genç ve ateşli olan bankacı masaya elini vurarak iki milyon ruble üzerine bahse gireceğini söyledi. Beş yıl tek başına bir bahçe evinde kalabilir misin? Genç hukukçu tereddüt etmeden beş değil, on beş yıl kalırım diyerek karşılık verdi. Böylece ertesi gün öğle vaktinden başlayarak on beş yıl sürecek o tuhaf sözleşme imzalandı.",
        ],
      },
      {
        id: "bahis-2",
        title: "02. Kitaplarla Geçen Yıllar",
        paragraphs: [
          "Tutsaklığın ilk yılında genç adam yalnızlıktan ve can sıkıntısından derin bir bunalıma sürüklendi. Bahçe evinden gece gündüz piyano sesleri yükseliyordu. İkinci yılda müzik tamamen kesildi ve yalnızca klasikler istedi. Beşinci yılda yeniden müzik duyuldu; pencereden bakan muhafızlar onu saatlerce yatağında uzanıp esnerken ya da kendi kendine konuşurken görüyordu.",
          "Altıncı yılın ikinci yarısında tutsak büyük bir tutkuyla diller, felsefe ve tarih çalışmaya başladı. Dört yıl içinde kendisine altı yüz cilt kitap gönderildi. Bankacıya yazdığı bir notta, altı farklı dilde yazdığı satırların uzmanlara okutulmasını rica ediyor, tek bir hata bile çıkmazsa bahçede bir el silah atılmasını istiyordu.",
          "Onuncu yıldan sonra masanın başından hiç kalkmadan yalnızca felsefe, dinler tarihi ve doğa bilimleri üzerine ciltler devirdi. Sanki dalgalı bir denizde bir gemi enkazından ötekine tutunur gibi, insanlığın bütün birikimini birkaç yılın içine sığdırmaya çalışıyordu.",
        ],
      },
      {
        id: "bahis-3",
        title: "03. Şafaktan Önceki Mektup",
        paragraphs: [
          "On beş yıllık sürenin dolmasına yalnızca bir gece kalmıştı. Yaşlı bankacı artık eski servetine sahip değildi; yarın öğlen ödeyeceği iki milyon onu tamamen iflasa sürükleyecekti. Yağmurlu gecede elinde fenerle bahçe evinin kapısını sessizce açtı.",
          "Masanın başında, zayıflamış omuzları ve gümüş rengine dönmüş saçlarıyla uyuyakalmış bir adam gördü. Önünde ince bir el yazısıyla kaleme alınmış bir mektup duruyordu. Bankacı titreyen elleriyle kâğıdı kaldırıp okudu.",
          "Mektupta genç adam, on beş yıl boyunca kitaplar aracılığıyla binlerce ömür yaşadığını, dağların doruklarından gün doğumlarını izlediğini ve bütün dünyevi servetlerin bir serap kadar geçici olduğunu anladığını yazıyordu. Parayı reddettiğini kanıtlamak için sürenin dolmasına beş saat kala bahçe evini kendiliğinden terk edecekti.",
        ],
      },
    ],
  },
  {
    id: "bogazici-sabahlari-deneme",
    title: "Boğaziçi Sabahları ve Okuma Notları",
    author: "M. Kerem Yalçın",
    year: "2026",
    category: "Deneme & Edebiyat",
    description:
      "Sessiz bir sabah masasında kitap okumanın ritmi, sesin metne kattığı hafıza ve şehir sabahlarına dair kısa edebi denemeler.",
    coverImage: "/src/assets/images/cover_istanbul_denemeleri_1796483422531.jpg",
    coverAccent: "#1E3A8A",
    addedAt: 1700000004000,
    chapters: [
      {
        id: "bogazici-1",
        title: "01. Sesin Hafızası",
        paragraphs: [
          "Bir kitabı sessizce okuduğumuzda kelimeler gözümüzün önünden hızla akar; bazen bir sayfanın sonuna vardığımızda ilk cümlenin rüzgârını unutmuş oluruz. Oysa aynı satırları sesli dinlediğimizde zaman yavaşlar, cümlelerin içindeki gizli duraklar ve nefes araları görünür hâle gelir.",
          "Eski zamanlarda okumak, tek başına yapılan sessiz bir eylem değil, odanın içine yayılan canlı bir sesti. Bir pencerenin kenarında, yağmurun camlara vurduğu akşamlarda bir kişi okur, diğerleri çaylarını yudumlayarak hayal gücünün sessiz sahnesinde dolaşırdı.",
          "İyi bir anlatıcının sesi, kitabın kenarına düşülmüş görünmez bir ışık gibidir. Ne yazarın önüne geçer ne de kelimeleri tekdüze bir sıraya dizer; yalnızca metnin kendi müziğini duymamıza aracılık eder.",
        ],
      },
      {
        id: "bogazici-2",
        title: "02. Boğaz’da İnce Bir Sis",
        paragraphs: [
          "Sabah saat altıda vapur düdükleri henüz başlamamışken, suyun üstünde gümüş rengi ince bir sis asılı durur. Karşı kıyının silueti, mürekkebi yeni kurumuş bir suluboya resim gibi yavaş yavaş belirginleşir.",
          "Balkon masasına bırakılan açık bir defterin sayfaları hafif rüzgârla kıpırdanır. Böyle sabahlarda yarım saatlik sakin bir dinleti, günün geri kalanındaki bütün kalabalığa karşı insanın içinde sessiz bir sığınak kurar.",
          "Bazen bir kitabın tek bir paragrafı, o sabahın kokusunu ve ışığını yıllar sonrasına taşıyan bir zaman kapsülüne dönüşür. Yıllar sonra aynı satırı yeniden duyduğunuzda, o serin sabahı bütün ayrıntılarıyla yeniden yaşarsınız.",
        ],
      },
    ],
  },
];
