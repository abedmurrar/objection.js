const expect = require('expect.js');
const { BoundedCache, memoizeBounded } = require('../../../lib/utils/boundedCache');
const { snakeCaseMappers } = require('../../../');

describe('BoundedCache', () => {
  it('should cache by key', () => {
    const cache = new BoundedCache();
    cache.set('a', 1);

    expect(cache.get('a')).to.equal(1);
    expect(cache.get('b')).to.equal(undefined);
  });

  it('should stop adding entries once it holds maxEntries', () => {
    const cache = new BoundedCache(2, 100);
    cache.set('a', 1);
    cache.set('b', 2);
    cache.set('c', 3);

    expect(cache.size).to.equal(2);
    expect(cache.get('a')).to.equal(1);
    expect(cache.get('b')).to.equal(2);
    expect(cache.get('c')).to.equal(undefined);
  });

  it('should stop adding entries once their keys add up to maxChars', () => {
    const cache = new BoundedCache(100, 10);
    cache.set('aaaa', 1);
    cache.set('bbbbbb', 2);
    cache.set('c', 3);

    expect(cache.get('aaaa')).to.equal(1);
    expect(cache.get('bbbbbb')).to.equal(2);
    expect(cache.get('c')).to.equal(undefined);
  });

  it('should cache a long key that fits into maxChars', () => {
    const cache = new BoundedCache(100, 2000);
    const key = 'a'.repeat(1500);
    cache.set(key, 1);

    expect(cache.get(key)).to.equal(1);
  });

  it('should count a key set twice once', () => {
    const cache = new BoundedCache(100, 8);
    cache.set('aaaa', 1);
    cache.set('aaaa', 1);
    cache.set('bbbb', 2);

    expect(cache.get('bbbb')).to.equal(2);
  });

  it('should count the length of a value given to set() toward maxChars', () => {
    // 'a' takes 1 + 10 characters and 'b' 1 + 9, which fills 21. 'c' doesn't fit.
    const cache = new BoundedCache(100, 21);
    cache.set('a', 1, 10);
    cache.set('b', 2, 9);
    cache.set('c', 3, 1);

    expect(cache.get('a')).to.equal(1);
    expect(cache.get('b')).to.equal(2);
    expect(cache.get('c')).to.equal(undefined);
  });

  it('should keep the default bounds', () => {
    const cache = new BoundedCache();

    expect(cache.maxEntries).to.equal(10000);
    expect(cache.maxChars).to.equal(1000000);
  });
});

describe('memoizeBounded', () => {
  it('should call the function once per input while there is room', () => {
    let calls = 0;
    const upper = memoizeBounded((str) => {
      calls++;
      return str.toUpperCase();
    });

    expect(upper('a')).to.equal('A');
    expect(upper('a')).to.equal('A');
    expect(calls).to.equal(1);
  });

  it('should stop caching after 10,000 inputs and still return the results', () => {
    let calls = 0;
    const upper = memoizeBounded((str) => {
      calls++;
      return str.toUpperCase();
    });

    for (let i = 0; i < 10001; ++i) {
      upper(`k${i}`);
    }

    calls = 0;
    expect(upper('k0')).to.equal('K0');
    expect(upper('k10000')).to.equal('K10000');
    expect(upper('k10000')).to.equal('K10000');
    // The first is cached, the last one isn't.
    expect(calls).to.equal(2);
  });

  it('should pass a value that is not a string through without caching it', () => {
    let calls = 0;
    const name = memoizeBounded((str) => {
      calls++;
      return String(str);
    });

    expect(name(undefined)).to.equal('undefined');
    expect(name(undefined)).to.equal('undefined');
    expect(calls).to.equal(2);
  });

  it('should keep snakeCaseMappers() working past the bound', () => {
    const { format, parse } = snakeCaseMappers();

    for (let i = 0; i < 10050; ++i) {
      format({ [`someKey${i}`]: i });
    }

    expect(format({ someNewKey: 1 })).to.eql({ some_new_key: 1 });
    expect(parse({ some_new_key: 1 })).to.eql({ someNewKey: 1 });
  });
});
