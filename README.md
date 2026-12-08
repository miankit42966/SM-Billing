# SM Billing

Windows par chalne wala SM Enterprises ka billing aur shop management app. Isme bills, quotations, payments aur MySQL database backups manage kar sakte hain.

## Windows setup

1. Node.js aur MySQL Server 8.0 install karein.
2. Pehli baar `setup.bat` chalayein. Ye app dependencies, local MySQL database aur Desktop shortcut setup karta hai.
3. **SM Billing** shortcut ya `start.bat` se app kholen. Default address `http://127.0.0.1:3210` hai.

Billing, printing, backups aur MySQL Workbench ke steps [Owner Guide](OWNER_GUIDE.md) mein hain. Unit tests ke liye `npm test` chalayein.
