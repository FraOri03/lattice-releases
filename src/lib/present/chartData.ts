export interface ChartData {
  /** the first column, used as the category axis */
  categories: string[]
  /** one entry per remaining column */
  series: { name: string; values: number[] }[]
}
