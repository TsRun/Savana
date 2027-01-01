const plain = (text) => text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/’/g, "'");

/** Lignes dont le libellé, le groupe ou la catégorie contient tous les mots cherchés, sans tenir compte des accents. */
export function searchRows(categories, query) {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return categories.flatMap(category => category.groups.map(group => ({
    id: `${category.id}|${group.label}`,
    label: `${category.label}, ${group.label.charAt(0).toLowerCase()}${group.label.slice(1)}`,
    folds: false,
    rows: group.rows.filter(row => {
      const text = plain(`${row.label} ${group.label} ${category.label}`);
      return words.every(word => text.includes(word));
    })
  }))).filter(group => group.rows.length);
}
