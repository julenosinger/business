// Public deployment coordinates, never credentials or proof of identity.
export const stagingOrigin = 'https://rc.estockmerge-erp-staging.pages.dev'
export const stagingOrganization = 'estockmerge-staging'
export const stagingBackend = 'https://estockmerge-bun-staging.onrender.com'
export const stagingHost = () => typeof location !== 'undefined' && location.origin === stagingOrigin
