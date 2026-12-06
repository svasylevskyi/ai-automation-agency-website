import { SocialNetworksForm } from "@/components/admin-forms";
import { requireOwner } from "@/server/owner-page";
import { getSocialNetworks } from "@/server/social-networks";

export default async function SocialNetworksPage() {
  await requireOwner();
  const { networks, version } = await getSocialNetworks();
  return (
    <>
      <div className="admin-title">
        <div>
          <div className="eyebrow">Settings</div>
          <h1>Social networks</h1>
          <p>Choose which profiles appear in the website menu and footer. Empty links stay hidden.</p>
        </div>
      </div>
      <SocialNetworksForm initial={networks} version={version} />
    </>
  );
}
