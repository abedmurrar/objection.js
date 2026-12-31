const fs = require('node:fs');
const path = require('node:path');
const expect = require('expect.js');

const DOC = path.join(__dirname, '..', '..', 'doc');
const read = (...file) => fs.readFileSync(path.join(DOC, ...file), 'utf8');

// Two recipes were in the table of the index and not in the menu of the site.
describe('the recipes of the docs', () => {
  const recipes = fs
    .readdirSync(path.join(DOC, 'recipes'))
    .filter((file) => file.endsWith('.md') && file !== 'README.md')
    // Pages that moved only redirect.
    .filter((file) => !read('recipes', file).includes('http-equiv: refresh'))
    .map((file) => file.replace('.md', ''));

  it('are all in the menu of the site and in the table of the index', () => {
    const config = read('.vitepress', 'config.mjs');
    const start = config.indexOf("'/recipes/': [");
    const menu = config.slice(start, config.indexOf('],', start));
    const index = read('recipes', 'README.md');

    const inMenu = [...menu.matchAll(/^\s+'?([\w-]+)'?: '/gm)].map((match) => match[1]);
    const inIndex = [...index.matchAll(/\(\/recipes\/([\w-]+)\.md/g)].map((match) => match[1]);

    expect(recipes.length).to.be.greaterThan(40);
    expect(recipes.filter((recipe) => !inMenu.includes(recipe))).to.eql([]);
    expect(recipes.filter((recipe) => !inIndex.includes(recipe))).to.eql([]);
    expect(inMenu.filter((recipe) => !recipes.includes(recipe))).to.eql([]);
  });
});
