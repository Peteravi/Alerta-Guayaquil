const fs = require("fs"),
  prettier = require("prettier");
(async () => {
  for (const filepath of process.argv.slice(2))
    fs.writeFileSync(
      filepath,
      await prettier.format(fs.readFileSync(filepath, "utf8"), { filepath }),
    );
})();
