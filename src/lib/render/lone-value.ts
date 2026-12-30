/** A value with no neighbour on either side has no line segment to be drawn by. */
export function isLoneValue(values:Float64Array,index:number):boolean {
  return Number.isFinite(values[index])&&!Number.isFinite(values[index-1])&&!Number.isFinite(values[index+1]);
}
