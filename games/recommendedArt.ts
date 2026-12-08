// The pictures of recommended servers (GameDescriptor.recommendedServers), by id. Window only:
// the descriptors stay free of asset imports. Used with each server's permission.
import histatuBanner from './hytale/assets/histatu-banner.jpg'
import histatuLogo from './hytale/assets/histatu-logo.png'

export const RECOMMENDED_ART: Record<string, { banner?: string; logo?: string }> = {
  // Histatu Network: the owner OK'd using their artwork (2026-12-07, docs/HYTALE.md)
  histatu: { banner: histatuBanner, logo: histatuLogo },
}
