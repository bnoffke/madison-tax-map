// Glossary, ported from components/glossary_definitions.py.

export interface GlossaryTerm {
  term: string;
  definition: string;
  /** HTML fragment for a formula (rendered as a stacked fraction). */
  formulaHtml?: string;
  interpretation?: string[];
  note?: string;
}

export interface GlossarySection {
  id: string;
  label: string;
  terms: GlossaryTerm[];
}

const frac = (num: string, den: string) =>
  `<span class="frac"><span>${num}</span><span>${den}</span></span>`;

export const GLOSSARY: readonly GlossarySection[] = [
  {
    id: 'metrics',
    label: 'Calculated metrics',
    terms: [
      {
        term: 'Net taxes per sq ft',
        definition: 'Net taxes divided by lot size, aggregated to the selected overlay type.',
      },
      {
        term: 'Land value per sq ft',
        definition: 'Land value divided by lot size, aggregated to the selected overlay type.',
        note: 'Can be used to inspect consistency of land value assessments across areas.',
      },
      {
        term: 'Land value alignment index',
        definition:
          'Measures alignment between land improvements and land value. Calculated as the ratio of total value share to land value share, relative to citywide assessments.',
        formulaHtml: frac(
          'Σ Total value<sub>area</sub> / Σ Total value<sub>city</sub>',
          'Σ Land value<sub>area</sub> / Σ Land value<sub>city</sub>',
        ),
        interpretation: ['< 1: underutilized land', '≈ 1: appropriately utilized land', '> 1: well-utilized land'],
        note: 'This interpretation is predicated on accurate land assessment.',
      },
      {
        term: 'Taxes per city street sq ft',
        definition:
          'Tax revenue normalized by infrastructure footprint, using city-maintained street area as a proxy. Street area is length times recorded width for city-maintained streets only (it excludes highways).',
      },
      {
        term: 'Vehicle pavement per dwelling unit',
        definition:
          'Total vehicle-oriented impervious surface (parking lots, unpaved parking, driveways, streets and alleys) divided by the number of dwelling units in the area. Only available for area plans and alder districts.',
        note: 'Dwelling units are used as a proxy for population.',
      },
      {
        term: 'People space per 100 sq ft vehicle pavement',
        definition:
          'People-oriented surface area divided by vehicle-oriented surface area, times 100. Higher means more space for people relative to vehicles. Only available for area plans and alder districts.',
        interpretation: ['> 100: more people space than vehicle pavement', '= 100: equal', '< 100: more vehicle pavement than people space'],
      },
    ],
  },
  {
    id: 'overlays',
    label: 'Overlay types',
    terms: [
      { term: 'Parcel', definition: 'An assessed property, drawn as the footprint of its site. A site with several parcels (such as condo units) is one shape.' },
      { term: 'Area plan', definition: 'City-designated geographic areas grouping land use plans, evaluated every 10 years.' },
      { term: 'Alder district', definition: 'Geographic districts for city council representation.' },
    ],
  },
  {
    id: 'methodology',
    label: 'Methodology',
    terms: [
      {
        term: 'Lot size',
        definition:
          'Total area of non-exempt parcels (net taxes > 0) within the selected geography. Applied uniformly across all overlay types and used in all per-square-foot calculations.',
      },
      {
        term: 'Impervious surface classification',
        definition: 'Impervious surfaces are tagged as either people surfaces or vehicle surfaces based on their type.',
        interpretation: ['People surfaces: sidewalks, playgrounds', 'Vehicle surfaces: parking, unpaved parking, driveways, streets, alleys'],
        note: "Surfaces labeled 'Sidewalks' also include shared-use paths and plazas. Surface areas are intersected with each overlay boundary and summed.",
      },
      {
        term: 'Dwelling unit',
        definition:
          'A single residential housing unit (a house, apartment or condo). Used as a proxy for population to normalize surface area metrics.',
        note: 'Available only for area plans and alder districts.',
      },
    ],
  },
];
