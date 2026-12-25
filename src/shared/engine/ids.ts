import { customAlphabet } from 'nanoid'

const nano = customAlphabet('0123456789abcdefghijklmnopqrstuvwxyz', 10)

/** Prefixed ids make project JSON and AI edit lists easy to read: clip_x8k2..., trk_..., med_... */
export const newId = (
  prefix: 'prj' | 'trk' | 'clip' | 'med' | 'fx' | 'tr' | 'cap' | 'cue' | 'lib' | 'job' | 'msg' | 'sug',
): string => `${prefix}_${nano()}`
