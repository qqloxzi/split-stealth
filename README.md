# Split Stealth

Monad Testnet için native MON ödeme demosu. Frontend, ERC-5564 şema 1 ile tek kullanımlık adresler üretir. Solidity kontratı, tek ödemeyi veya 8–10 rastgele parçaya ayrılmış toplamı tek işlemde aktarır. Kontrat kendi adresinde ERC-5564 biçiminde `Announcement` olayları yayımlar. Alıcı ekranı bu adresin olaylarını dört saniyede bir tarar.

## Herkese açık demo

[Split Stealth’i aç](https://qqloxzi.github.io/split-stealth/). Gönderici için Monad Testnet destekleyen bir tarayıcı cüzdanı ve [test MON](https://faucet.monad.xyz/) gerekir. Alıcı meta-adres oluşturmak veya ödemeleri taramak için cüzdan bağlamadan başlayabilir.

GitHub Pages derlemesi, [.env.production](.env.production) dosyasındaki halka açık RPC adresini, kontrat adresini ve dağıtım bloğunu kullanır. `npm ci` ve `npm run build -- --base=./` komutlarıyla aynı statik derlemeyi yerelde üretebilirsin.

## Yeni Monad Testnet dağıtımı

Node 22.12 veya üzeri ve test MON ile fonlanmış bir dağıtım cüzdanı gerekir.

```bash
npm ci
cp .env.example .env
```

`.env` dosyasındaki `DEPLOYER_PRIVATE_KEY` alanına test cüzdanının özel anahtarını gir. `npm run deploy` çıktısındaki dört `VITE_*` satırını `.env.local` dosyasına kopyala. Dağıtım anahtarını bu dosyaya ekleme.

```bash
npm run dev
```

Vite'ın verdiği adresi iki sekmede aç. Alıcı sekmesinde meta-adresi oluştur, anahtar yedeğini indir ve meta-adresi gönderici sekmesine yapıştır. Gönderici cüzdanında işlemi onayla. Gelen parçalar alıcı sekmesinde belirir. Bir çekim adresi gir ve istediğin parçanın **Çek** düğmesine bas. Ağ ücreti o parçadan ödenir.

## Yerel doğrulama

Bir terminalde `anvil` çalıştır. İkinci terminalde `npm test` çalıştır. Test kontratı dağıtır, 100 MON gönderir, başka bir alıcı kimliğinin ilanları eşleştiremediğini doğrular ve tüm parçaları çeker.

Yerel frontend demosu için aşağıdaki dağıtım çıktısını `.env.local` dosyasına kopyala, tarayıcı cüzdanına bir Anvil test hesabı ekle ve `npm run dev` çalıştır.

```bash
CHAIN_ID=31337 RPC_URL=http://127.0.0.1:8545 npm run deploy
```

## Zincirde görülenler

- Gönderici, işlem toplamı, parça tutarları ve hedef stealth adresler herkese açıktır. Aynı işlemdeki parçalar birlikte görülebilir.
- Alıcının ana adresi ödeme sırasında kullanılmaz. Çekim adresi ve çekim işlemleri zincirde görünür.
- Kontrat kalıcı uygulama depolaması kullanmaz. Bir ödeme içindeki aktarımlar aynı işlemde yürür. Paralel yürütme ve gerçek ağ gecikmesi ayrıca ölçülmelidir.
- Alıcı anahtarları sekmenin belleğinde tutulur. Yeni adreslerin yedeğinde, yeniden taramayı hızlandıran başlangıç bloğu da saklanır. Anahtar yedeği şifresizdir ve fonları harcayabilir. Yedeğini yalnızca kendin sakla.

## Gizli MON bakiyesi prototipi

[Gizli bakiye CLI'si](shielded/README.md) MON'u bir havuzda yatırma, gizli ödeme yapma, yeni alıcı bakiyesini tarama ve normal adrese çekme akışını içerir. Web demosunda **Gizli bakiye** bağlantısı ayrı havuzun alım adresi, ödeme talebi ve gizli ödeme ekranını açar.
