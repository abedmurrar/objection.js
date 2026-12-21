const fs = require('node:fs');
const path = require('node:path');
const { parsePage, runPage } = require('../../../testUtils/docCode');

const recipes = path.join(__dirname, '../../../doc/recipes');

// The code of every recipe runs, on the example schema of the docs with its
// rows, so that a recipe that stops working fails the tests. See
// testUtils/docCode.js for the comments that a page uses to skip a block,
// expect it to throw, run it on some databases only, or run hidden setup code.
module.exports = (session) => {
  describe('the code of the recipes', () => {
    const pages = fs
      .readdirSync(recipes)
      .filter((file) => file.endsWith('.md') && file !== 'README.md')
      .sort();

    for (const page of pages) {
      const file = path.join(recipes, page);
      const { skipPage, steps } = parsePage(fs.readFileSync(file, 'utf8'));

      if (skipPage || steps.length === 0) {
        it.skip(`${page}: ${skipPage || 'no code'}`);
        continue;
      }

      it(page, async () => {
        await runPage(session.knex, file);
      });
    }
  });
};
