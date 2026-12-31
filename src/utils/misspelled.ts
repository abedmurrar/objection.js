// Whether `name` is `known` with at most `maxMistakes` typing mistakes. Upper and lower case
// letters are the same.
function isMisspelled(name: string, known: string, maxMistakes: number): boolean {
  return (
    Math.abs(name.length - known.length) <= maxMistakes &&
    countMistakes(name.toLowerCase(), known.toLowerCase()) <= maxMistakes
  );
}

// How many letters to add, remove, replace or swap with the next one to turn `a` into `b`.
function countMistakes(a: string, b: string): number {
  let beforePrevious: number[] = [];
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);

  for (let i = 1; i <= a.length; ++i) {
    const row = [i];

    for (let j = 1; j <= b.length; ++j) {
      row[j] = Math.min(
        previous[j] + 1,
        row[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      );

      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        row[j] = Math.min(row[j], beforePrevious[j - 2] + 1);
      }
    }

    beforePrevious = previous;
    previous = row;
  }

  return previous[b.length];
}

export { isMisspelled };
