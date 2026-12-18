const fs = require("node:fs");
const path = require("node:path");
const pngToIco = require("png-to-ico");

const source = path.join(__dirname, "..", "app", "icons", "icon-512.png");
const target = path.join(__dirname, "..", "app", "icons", "icon.ico");

pngToIco(source)
  .then(buffer => fs.writeFileSync(target, buffer))
  .catch(error => {
    console.error("Не удалось создать иконку Windows:", error);
    process.exitCode = 1;
  });
