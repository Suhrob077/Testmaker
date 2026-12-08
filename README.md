# TestMaker — Firebase + Sayt + Telegram Bot + Guruh Quiz

GitHub + Firebase (Hosting, Firestore, Realtime Database, Storage, Cloud Functions) asosidagi to'liq integratsiyalashgan tizim.

## Arxitektura (Yagona Firebase bazasi)
- **Sayt + Telegram Mini App (`src/`)**: Firebase Hosting'da ishlaydi. Testlar, GAME-T (20s–60s taymer, TOP 10), Pro-tahrirlash, Pay chek yuborish va Adminga murojaat.
- **Firebase Cloud Functions (`functions/index.js`)**: `telegramWebhook` funksiyasi orqali Telegram botni to'g'ridan-to'g'ri Firebase ichida ishlatadi (`/api/telegram`).
- **Bot (`bot/`)**: Savollarni **Firestore** (`modules`, `vipQuestions`) dan oladi va foydalanuvchi yuklagan fayllarni **Firebase Storage** + **Firestore** ga saqlaydi. Shuningdek, lokal kompyuter/VPS da polling rejimida ham ishga tushirish mumkin.

## 1. Sayt va Firebase Rules ni deploy qilish
```bash
npm install
npm run build
firebase deploy --only hosting,firestore,database,storage
```

## 2. Botni Firebase Cloud Functions ga ulash (tavsiya etilgan)
1. `functions/.env` faylini yarating (`bot/.env.example` dan nusxalab `BOT_TOKEN`, `ADMIN_TG_IDS`, `CARD_NUMBER`, `WEBAPP_URL` ni kiriting).
2. Deploy qiling:
```bash
cd functions && npm install && cd ..
firebase deploy --only functions,hosting
```
3. Telegram Webhook'ni bir marta ulang (brauzerda oching):
```
https://api.telegram.org/bot<BOT_TOKEN>/setWebhook?url=https://<SIZNING_SAYT>/api/telegram
```

## 3. Yoki Botni alohida serverda (Polling) ishga tushirish
```bash
cd bot
npm install
# bot/.env va bot/serviceAccountKey.json ni kiriting
npm start
```
