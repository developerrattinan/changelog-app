# บันทึกการแก้ไขเว็บไซต์ rattinan.com — เวอร์ชันออนไลน์ (Vercel + Neon)

ทุกคนในทีมเปิดผ่าน URL เดียวกัน ใช้รหัสผ่านร่วมกัน และเห็นข้อมูลชุดเดียวกัน

```
public/index.html   หน้า dashboard (ฟอร์ม, ตัวกรอง, กราฟ, Export, พิมพ์รายงาน)
api/entries.js      API: ดึง / เพิ่ม-แก้ไข / นำเข้า / ลบ รายการ
api/login.js        API: เข้าสู่ระบบด้วยรหัสผ่านทีม
api/_lib.js         ตรวจข้อมูล, cookie, ฐานข้อมูล (สร้างตาราง entries ให้อัตโนมัติ)
dev-server.mjs      เซิร์ฟเวอร์ทดสอบในเครื่อง
```

## Deploy ขึ้น Vercel

### วิธี A — ผ่าน GitHub (แนะนำ: push แล้ว deploy อัตโนมัติ)
1. สร้าง repo ใหม่ใน GitHub (ตั้งเป็น **Private**) แล้ว push โฟลเดอร์นี้
   ```
   cd changelog-app
   git init
   git add .
   git commit -m "Changelog dashboard"
   git branch -M main
   git remote add origin https://github.com/<บัญชี>/rattinan-changelog.git
   git push -u origin main
   ```
2. ที่ vercel.com → **Add New → Project** → เลือก repo → Framework Preset: **Other** → Deploy
3. ในโปรเจกต์ → **Storage → Create Database → Neon (Postgres)** → Connect กับโปรเจกต์นี้
   (Vercel จะใส่ `DATABASE_URL` ให้อัตโนมัติ)
4. **Settings → Environment Variables** เพิ่ม
   - `APP_PASSWORD` = รหัสผ่านทีม (ยาว ๆ เดายาก)
   - `SESSION_SECRET` = สตริงสุ่มยาว ๆ
5. **Deployments → Redeploy** เพื่อให้ค่าใหม่มีผล

### วิธี B — ไม่ใช้ git (Vercel CLI)
```
npm i -g vercel
cd changelog-app
vercel          # ครั้งแรก: login + สร้างโปรเจกต์
```
จากนั้นทำข้อ 3–4 ด้านบนในเว็บ Vercel แล้วรัน `vercel --prod` ทุกครั้งที่แก้โค้ด

## ย้ายข้อมูลเดิมเข้าระบบ
เข้าเว็บ → **Import CSV** → เลือกไฟล์ `changelog.csv` เดิม (จาก `data/changelog/`)
รายการที่ id ซ้ำจะถูกเขียนทับ ไม่เกิดรายการซ้ำ

## ทดสอบในเครื่อง
```
cd changelog-app
copy .env.example .env.local     # แล้วแก้ APP_PASSWORD
npm install
npm run dev                      # เปิด http://127.0.0.1:3000
```
ถ้าไม่ใส่ `DATABASE_URL` ข้อมูลจะเก็บใน `.dev-data.json` (ใช้ทดสอบเท่านั้น)

## ความปลอดภัย
- ทุก API ต้องเข้าสู่ระบบก่อน cookie เป็น HttpOnly + Secure อายุ 30 วัน
- เปลี่ยน `SESSION_SECRET` แล้ว Redeploy = ทุกคนถูกออกจากระบบ (ใช้เมื่อเปลี่ยนรหัสผ่าน)
- หน้าเว็บตั้ง `noindex` ไม่ให้ Google เก็บ
- ข้อมูลสำรอง: กด Export CSV เป็นระยะ หรือใช้ระบบ backup ของ Neon

## หน้า Plugin (ผลสแกนรายสัปดาห์)
- หน้า `/plugins.html` ใช้รหัสผ่านทีมเดียวกัน ดูได้อย่างเดียว และเลือกดูรอบเก่าได้
- `api/scans.js` รับและแสดงผลสแกน ตาราง `plugin_scans` ถูกสร้างให้อัตโนมัติ
- ใน Vercel → **Settings → Environment Variables** เพิ่ม `SCAN_TOKEN` (สุ่มอย่างน้อย 32 ตัวอักษร) แล้ว Redeploy
- เครื่องที่สแกนใช้ `plugin-monitor/push_scan.py` ส่งผล โดยใส่ `SCAN_URL` และ `SCAN_TOKEN` ใน `plugin-monitor/scan.env`
- `SCAN_TOKEN` เพิ่มผลสแกนและอ่านรายการ license ได้เท่านั้น อ่านหรือแก้บันทึกการแก้ไขไม่ได้
- `api/licenses.js` เก็บวันหมดอายุ license ที่ทีมกรอก (ไม่เก็บ license key) ตาราง `plugin_licenses` ถูกสร้างให้อัตโนมัติ
- อีเมลเตือน license ส่งโดยงานรายวันบนเครื่องที่รัน `plugin-monitor/license_reminders.py`
- ทดสอบโค้ด: `npm test`
