/** Compare tabs in memory. Only an opted-in local queue save may retain a container reference. */
export function queueContainer(tab: object) {
  const id = "cookieStoreId" in tab ? tab.cookieStoreId : undefined
  return typeof id === "string" && id ? id : undefined
}
