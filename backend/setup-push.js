import fs from "node:fs";
import webpush from "web-push";
import "dotenv/config";
if (process.env.VAPID_PUBLIC_KEY || process.env.VAPID_PRIVATE_KEY)
  console.log("Ya existen claves VAPID. Se conservaron.");
else {
  const keys = webpush.generateVAPIDKeys();
  fs.appendFileSync(
    ".env",
    "\nVAPID_PUBLIC_KEY=" +
      keys.publicKey +
      "\nVAPID_PRIVATE_KEY=" +
      keys.privateKey +
      "\nVAPID_SUBJECT=https://localhost:3000/\n",
  );
  console.log("Claves locales VAPID creadas en .env.");
}
