export const TRAINING_YEARS = [1, 2, 3, 4];

/** The year of groups and batches whose bank or roster file has no "year", and the year the page opens on. */
export const DEFAULT_TRAINING_YEAR = 2;

export const trainingYearOf = (item: { year?: number | null }) => item.year ?? DEFAULT_TRAINING_YEAR;
