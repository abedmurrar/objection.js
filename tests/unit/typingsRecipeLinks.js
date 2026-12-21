const fs = require('node:fs');
const path = require('node:path');
const expect = require('expect.js');

const root = path.join(__dirname, '../..');
const typings = fs.readFileSync(path.join(root, 'typings/objection/index.d.ts'), 'utf8');
const recipesUrl = 'https://abedmurrar.github.io/objection.js/recipes/';

// The id that the docs site gives a heading.
function slugOf(heading) {
  return heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-|-$/g, '');
}

function anchorsOf(page) {
  const markdown = fs.readFileSync(path.join(root, 'doc/recipes', `${page}.md`), 'utf8');
  const text = markdown.replace(/```[\s\S]*?```/g, '');
  return [...text.matchAll(/^#+ (.+)$/gm)].map((match) => slugOf(match[1]));
}

// Editors show the comments of the typings on hover, so a recipe that is
// renamed would leave dead links in them.
describe('the recipe links of the typings', () => {
  const links = new Set(
    [...typings.matchAll(/\{@link (\S+) \|/g)]
      .map((match) => match[1])
      .filter((url) => url.startsWith(recipesUrl)),
  );

  it('are found', () => {
    expect(links.size).to.be.greaterThan(20);
  });

  for (const url of links) {
    const [page, anchor] = url.slice(recipesUrl.length).split('#');

    it(url.slice(recipesUrl.length), () => {
      const anchors = anchorsOf(page);

      if (anchor) {
        expect(anchors).to.contain(anchor);
      }
    });
  }
});
