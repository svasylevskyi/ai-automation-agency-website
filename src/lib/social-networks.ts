export const networkKeys = ["linkedin", "facebook", "instagram"] as const;
export type NetworkKey = (typeof networkKeys)[number];
export const networkLabels: Record<NetworkKey, string> = {
  linkedin: "LinkedIn",
  facebook: "Facebook",
  instagram: "Instagram",
};

export type SocialNetworks = Record<NetworkKey, { url: string; visible: boolean }>;

export function publicSocialLinks(networks: SocialNetworks) {
  return networkKeys
    .filter((key) => networks[key].visible && networks[key].url !== "")
    .map((network) => ({ network, url: networks[network].url }));
}
