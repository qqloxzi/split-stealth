# Gizli MON bakiyesi

Split Stealth’in web ve CLI prototipi. Native MON havuza yatırılır. Havuz içi ödeme, alıcıya ait şifreli bir kayıt ve gerekirse gönderen için para üstü kaydı üretir. Bir relayer gazı ödeyip kanıtı zincire gönderebilir. Alıcı ödemeyi kendi anahtarıyla bulup gizli bakiyeden yeniden harcayabilir veya normal bir adrese çekebilir.

**Yalnızca değersiz test MON için.** Bu prototip denetlenmedi. Kurulum betiği yerel, tek katılımcılı bir Groth16 kurulumu üretir. Normal cüzdandan yaptığın yatırma ve normal cüzdana yapılan çekim açık işlemlerdir. Havuzda az işlem varsa işlem tutarları ve zamanlama üzerinden bağlantı kurulabilir. Relayer, kendisine gönderilen isteği ve ağ bağlantısını görebilir.

## Web demosu

[Monad Testnet gizli bakiye ekranını aç](https://qqloxzi.github.io/split-stealth/shielded.html). Gizli cüzdanı oluştur ve yedeğini indir. **Gizli al** bölümünde tutarı girip ödeme talebi bağlantısı oluştur. Ödeyen taraf aynı havuzda test MON’u yatırdıktan sonra bağlantıyı açabilir veya gizli adresi elle girebilir.

**Ödeme kanıtı oluştur** adımı tarayıcıda çalışır. Yayınlayacak kişi, **Kanıtı indir** ile alınan dosyayı kendi tarayıcısında **Kanıtı yayınla** bölümüne yükleyip ayrı gaz cüzdanıyla onaylayabilir. Alıcı **Bakiyeyi tara** ile gelen kaydı bulabilir. Yayınlama işlemi için test MON gerekir. Normal adrese çekim yalnızca CLI akışında vardır.

Web derlemesi `public/shielded-proof/` altındaki açık WASM ve `.zkey` dosyalarını kullanır. Bunlar `.env.production` dosyasındaki Testnet havuzunun doğrulayıcısıyla eşleşir. Kendi deneme havuzunu kurduğunda o havuzun doğrulayıcısıyla eşleşen dosyaları kullan.

## Yerel demo

Node 22.12+, OpenSSL ve Anvil gerekir. İlk komut kanıt devresini ve bu havuz için Solidity doğrulayıcısını üretir. Havuzu kullananlar aynı dağıtıma ait WASM ve `.zkey` dosyasını kullanmalı. Kurulumu tekrar çalıştırmak yeni bir doğrulama anahtarı üretir.

```bash
npm ci
npm run shielded:setup
anvil
```

Ayrı terminalde kontratı dağıt ve çıktıda verilen iki satırı kabuğa `export` ile aktar.

```bash
npm run shielded -- deploy
export SHIELDED_POOL=0x...
export SHIELDED_START_BLOCK=1
npm run shielded -- wallet shielded-wallet-alice.json
npm run shielded -- wallet shielded-wallet-bob.json
```

Her `wallet` komutu paylaşılabilir bir `shielded:monad:…` adresi yazdırır. JSON dosyası özel anahtarları içerir. Dosyayı kendinde tut ve yalnızca alım adresini paylaş.

Alice'in adresini `ALICE_ADDRESS`, Bob'un adresini `BOB_ADDRESS`, Bob'un normal test cüzdanını `BOB_TEST_WALLET` olarak ayarlayıp akışı çalıştır.

```bash
npm run shielded -- deposit "$ALICE_ADDRESS" 2
npm run shielded -- transfer shielded-wallet-alice.json "$BOB_ADDRESS" 1.25 shielded-note-payment.json
SHIELDED_SIGNER_INDEX=1 npm run shielded -- submit shielded-note-payment.json
npm run shielded -- balance shielded-wallet-bob.json
npm run shielded -- withdraw shielded-wallet-bob.json "$BOB_TEST_WALLET" 1 shielded-note-withdrawal.json
SHIELDED_SIGNER_INDEX=1 npm run shielded -- submit shielded-note-withdrawal.json
```

Son durumda Bob'un normal cüzdanına 1 MON gider. 0,25 MON Bob'un ve 0,75 MON Alice'in gizli bakiyesinde kalır. Gönderici ve çekim sahibi kanıtı yerel üretir. `submit` işlemini yapan relayer kanıt dosyasına ve kendi test MON bakiyesine ihtiyaç duyar. Teslim edilmemiş kanıt dosyalarını da yerelde sakla.

## Monad Testnet

Yerel komutlarla aynı akış çalışır. Aşağıdaki değişkenleri ayarla ve yukarıdaki dağıtım adımlarını izle. `SHIELDED_SIGNER_KEY` için yalnızca test cüzdanı anahtarı kullan. Yatıran ile relayer ayrı test cüzdanları kullanabilir. Gizli ödeme ve çekim kanıtlarını üreten cüzdanın normal bir gas cüzdanına ihtiyacı yoktur.

```bash
export SHIELDED_CHAIN_ID=10143
export SHIELDED_RPC_URL=https://testnet-rpc.monad.xyz
```

## Protokol ve doğrulama

- Yatırma sırasında sözleşme açık MON tutarını Poseidon taahhüdüne bağlar. Şifreli kayıt bir duyuruda yayımlanır.
- Groth16 kanıtı, geçerli bir Merkle köküne dahil olan kaydın harcama anahtarını bildiğini ve girdi tutarının gizli çıktılar ile varsa açık çekim toplamına eşit olduğunu doğrular.
- Her harcamada yayımlanan nullifier aynı kaydın ikinci kez harcanmasını önler. Kanıt ayrıca ağ, havuz, çekim hedefi, miktar ve şifreli çıktılara bağlıdır.
- Bir işlem tek bir girdi kaydını harcar. Toplam bakiye birkaç küçük kayda bölünmüşse her kaydı ayrı işlemle harcamak gerekir. Bir gizli işlem en fazla iki kayıt üretir. Havuza yeni kayıt kapasitesi 65.536'dır. Ağaç dolduğunda tam kayıt çekimleri yapılabilir.
- Alıcı CLI'si olay geçmişini baştan tarar. Testnet demo ölçeği için tasarlandı. Web ekranında yayınlayıcı kendi gaz cüzdanını bağlar. Barındırılan bir relayer servisi yoktur.

`npm run shielded:test`, Anvil üzerinde yatırma, ayrı bir gas ödeyen hesapla gizli ödeme, alıcının şifreli kaydı bulması, ikinci harcamanın reddedilmesi, değiştirilmiş şifreli veri ve çekim hedefinin reddedilmesi ile normal adrese çekimi doğrular.
