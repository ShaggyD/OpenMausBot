import { t } from "@/lib/i18n";
import { isPlacedBot } from "@/lib/place-rows";
import { useOwnerOrAdmin } from "@/lib/use-owner-or-admin";
import type { Bot } from "@/state/store";
import { useStoreDispatch, useStoreSelector } from "@/state/store-select";
import { Switch } from "./SettingsPrimitives";

export function WorkspaceGuidanceSwitch({ bot }: { bot: Bot }) {
  const admin = useOwnerOrAdmin();
  const cloud = useStoreSelector(state => state.config?.cloudHome);
  const dispatch = useStoreDispatch();
  if (!admin || cloud || isPlacedBot(bot) || bot.computer === "off" || bot.yourAccess === "view") return null;
  const checked = bot.workspaceGuidance === true;
  const label = t("computer.workspaceGuidance");
  return (
    <div className="mt-3 flex items-center gap-3 border-t border-hairline/40 pt-3">
      <div className="min-w-0 flex-1">
        <div className="text-[13px] font-medium text-ink">{label}</div>
        <p className="mt-1 text-[12px] leading-5 text-ink-secondary">{t("computer.workspaceGuidanceHint")}</p>
      </div>
      <Switch checked={checked} aria-label={label} onClick={() => dispatch({
        type: "updateBot", botId: bot.id, patch: { workspaceGuidance: !checked },
      })} />
    </div>
  );
}
