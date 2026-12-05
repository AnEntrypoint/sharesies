const REASONS = {
  EACCES: 'you are not allowed to',
  EPERM: 'the system does not allow it',
  ENOENT: 'it does not exist',
  EEXIST: 'part of that path is a file, not a folder',
  ENOTDIR: 'part of that path is a file, not a folder',
  EISDIR: 'it is a folder',
  EROFS: 'that place is read only',
  ENOSPC: 'the disk is full'
}

export function onFile(what, file, remedy, task) {
  try {
    return task()
  } catch (err) {
    if (!err?.code) throw err
    throw new Error('cannot ' + what + ' ' + file + ': ' + (REASONS[err.code] ?? 'the system refused') + ' [' + err.code + ']. ' + remedy, { cause: err })
  }
}
