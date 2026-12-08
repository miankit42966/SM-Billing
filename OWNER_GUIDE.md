# SM Billing — Owner Guide (Simple Hinglish)

## App kaise kholen

Desktop par **SM Billing** shortcut double-click karein. Private database aur app khud start honge, phir browser khulega. App sirf isi computer par `127.0.0.1:3210` par chalta hai.

Band karne ke liye project folder ka **Stop SM Billing.bat** double-click karein. Isse app aur private MySQL safely band honge.

## Naya bill

1. Left side **New Bill** kholen.
2. Customer naam, phone, address aur item details bharen.
3. Quantity aur rate dalne par total automatic aayega. Rate ke baad Enter dabane par next row add hoti hai.
4. **Save** ya **Save & Print** dabayein. Double-click se duplicate save nahi hoga.
5. Print screen me **Print / Save as PDF** dabayein. PDF ke liye printer me “Save as PDF” choose karein.

Invoice ka navy-yellow template fixed hai. Pehli 10 rows bharne ke baad extra rows usi page par judti hain jab tak A4 sheet me jagah hai. Jab jagah kam pade, baaki items ya totals, bank details, terms aur signature agle page par aate hain. Har page par wahi header aur footer aata hai.

Shop GSTIN blank ho to app **BILL / ESTIMATE** banata hai aur GST zero lock rehta hai. Settings me Shop GSTIN bharne ke baad tax invoice, HSN/SAC aur Maharashtra ke liye CGST/SGST (dusre state ke liye IGST) automatic hota hai.

PAN, GSTIN, bank name, account number, IFSC aur branch ko **Settings** me update karein. Ye details printed invoice ke fixed boxes me dikhengi. Shop ka naam, logo aur contact details invoice template me printed hain.

## Quotation

**Quotations → New Quotation** me customer aur items bhar kar **Save & Print** karein. Har quotation ka alag enquiry number hota hai, jaise `QT-0001`. **Blank Quotation** se khaali format print kar sakte hain.

Saved quotation kholkar **Edit**, **Duplicate**, **Cancel Quotation** ya **Print / PDF** use karein. **Create Bill Draft** customer aur items bill form me copy karta hai. Bill tabhi banta hai jab aap draft ko save karte hain.

## Udhaar / payment


**Payments** me pending bill ke saamne **Receive** dabayein. Date, amount aur mode bhar kar save karein. Balance se zyada payment app accept nahi karega.

## Bill dhoondhna ya cancel karna

**All Bills** me bill number, customer ya phone se search karein. Bill kholkar Print, Edit, Duplicate ya Cancel kar sakte hain. Cancelled bill delete nahi hota aur uska number dobara use nahi hota.

## Backup

Settings → **Download Backup** se `.sql` file save karein. App start hote waqt daily automatic backup banata hai aur last 30 rakhta hai. Restore ke liye Settings → Restore Backup, file choose karein aur `RESTORE` type karein. Restore se pehle safety backup automatically banta hai.

Bill saving, bill-number allocation aur payments database transaction me hote hain. Ek hi time par multiple save hone par bhi bill number duplicate nahi hoga aur balance se zyada concurrent payment accept nahi hogi.

## MySQL Workbench

`DB_CREDENTIALS.txt` kholen. Workbench me **+** connection banayein:

- Connection Name: `SM Billing`
- Hostname: `127.0.0.1`
- Port: file me diya private port (normally `3307`)
- Username: `sm_billing_app`
- Password: `DB_CREDENTIALS.txt` wala app password; “Store in Vault” kar sakte hain
- Default Schema: `sm_billing`

Ye private database hai. Computer par kisi aur MySQL server ko app touch nahi karta.

## Common problems

- Browser na khule: `start.bat` double-click karein, 10 seconds wait karein.
- “MySQL could not start”: `%LOCALAPPDATA%\SMBilling\mysql-error.log` dekhein. Computer restart karke `start.bat` try karein.
- Print me colours na aaye: browser print dialog me **Background graphics** enable karein.
- Password bhool gaye: `DB_CREDENTIALS.txt` app login password nahi rakhta. Database expert se owner lock disable karwayein; database folder delete na karein.
- Data kabhi manually delete/reset na karein. Restore se pehle naya backup download karein.
