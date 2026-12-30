const TEST_FILE =
  /\.(test|spec|cy)\.[cm]?[jt]sx?$|(^|\/)test_[^/]+\.py$|_test\.py$|(^|\/)(__tests__|e2e)\/[^/]+\.[cm]?[jt]sx?$/

/** Whether a file holds tests, by its path. */
export const isTestFile = (path: string) => TEST_FILE.test(path)
