export const STOP = 78
export const RETRY = 75

export const withStatus = (status, error) => Object.assign(error, { exitStatus: status })
export const forGood = (message) => withStatus(STOP, new Error(message))
export const forNow = (message) => withStatus(RETRY, new Error(message))

export function stoppingOnError(task) {
  try {
    return task()
  } catch (error) {
    throw withStatus(STOP, error)
  }
}
