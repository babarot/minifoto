/** The names of the made-up photos there are, as backend/internal/immichtest has them. */
export const photoSets = ['empty', 'ordinary', 'plain', 'large'] as const

export type PhotoSet = (typeof photoSets)[number]
