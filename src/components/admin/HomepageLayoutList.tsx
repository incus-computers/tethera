"use client";

import { GripVertical } from "lucide-react";
import { Fragment, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { FloatingReorderRow, ReorderGap, useAnimatedRowReorder } from "./AnimatedRowReorder";
import { homepageSectionName, type HomepageModuleItem } from "@/lib/data/homepageConfig";
import styles from "./PromotionsWorkspace.module.css";

type SectionId = HomepageModuleItem["id"];
const sectionNames: Record<SectionId, string> = {
  brand_marquee: "Brand logos",
  promotional_banners: "Homepage banners",
  custom_pc_hero: "PC builder showcase",
  prebuilt_systems: "Featured prebuilt PCs",
  component_catalog: "Component catalogue",
};

interface HomepageLayoutListProps {
  modules: HomepageModuleItem[];
  setModules: Dispatch<SetStateAction<HomepageModuleItem[]>>;
  saving: boolean;
  onManageBanners: () => void;
  onEdit: (id: "brand_marquee" | "custom_pc_hero" | "prebuilt_systems") => void;
}

export function HomepageLayoutList({ modules, setModules, saving, onManageBanners, onEdit }: HomepageLayoutListProps) {
  const [announcement, setAnnouncement] = useState("");
  const [editingCatalogName, setEditingCatalogName] = useState(false);
  const nameAction = useRef<HTMLButtonElement>(null);
  const ids = modules.map(module => module.id);
  const { list, preview, handle, rowState, openGap } = useAnimatedRowReorder<HTMLDivElement>({
    ids,
    rowAttribute: "data-homepage-section",
    disabled: saving,
    onReorder: (next, { id, index }) => {
      const byId = new Map<string, HomepageModuleItem>(modules.map(module => [module.id, module]));
      setModules(next.map(id => byId.get(id)!));
      setAnnouncement(`${sectionNames[byId.get(id)!.id]} moved to position ${index + 1}.`);
    },
  });

  function renderRow(mod: HomepageModuleItem, index: number, floating = false) {
    const id = mod.id;
    const name = homepageSectionName(mod);
    const editing = !floating && mod.id === "component_catalog" && editingCatalogName;
    return (
      <>
        <button type="button" className={`${styles.reorderGrip} ${styles.position}`}
          aria-label={`Reorder ${sectionNames[mod.id]}`}
          aria-description="Drag the handle or use the Up and Down arrow keys."
          title="Drag to reorder or use the arrow keys"
          disabled={floating || saving || modules.length < 2}
          {...(floating ? {} : handle(mod.id))}
        >
          <span className={styles.reorderGripContent}>
            <GripVertical size={16} aria-hidden="true" />{index + 1}
          </span>
        </button>
        <div className={styles.sectionName}>
          {(editing || name !== sectionNames[mod.id]) && <small>{sectionNames[mod.id]}</small>}
          {editing ? (
            <form id={`rename-homepage-${mod.id}`} onSubmit={event => {
              event.preventDefault();
              if (!name.trim()) return;
              setEditingCatalogName(false);
              nameAction.current?.focus();
            }}>
              <input type="text" maxLength={100} required autoFocus aria-label={`Section name for ${sectionNames[mod.id]}`}
                value={name} disabled={saving}
                onChange={event => {
                  const nextName = event.target.value;
                  setModules(previous => previous.map(item => item.id === mod.id ? { ...item, name: nextName } : item));
                }} />
            </form>
          ) : <span>{name}</span>}
        </div>
        <label className={styles.visibility}>
          <input type="checkbox" checked={mod.enabled} aria-label={`Show ${sectionNames[mod.id]} on homepage`}
            disabled={floating} onChange={() => setModules(previous => previous.map(item =>
              item.id === mod.id ? { ...item, enabled: !item.enabled } : item))} />Visible
        </label>
        {id !== "component_catalog" ? (
          <button type="button" className={styles.sectionEdit} disabled={floating}
            aria-label={`Edit ${sectionNames[id]}`}
            onClick={() => id === "promotional_banners" ? onManageBanners() : onEdit(id)}>
            Edit
          </button>
        ) : (
          <button type={editing ? "submit" : "button"} form={editing ? `rename-homepage-${mod.id}` : undefined}
            className={styles.sectionEdit} ref={editing ? nameAction : undefined}
            aria-label={`${editing ? "Finish editing" : "Edit"} ${sectionNames[mod.id]} name`}
            disabled={floating || saving || (editing && !name.trim())}
            onClick={editing ? undefined : event => {
              event.preventDefault();
              setEditingCatalogName(true);
            }}>
            {editing ? "Done" : "Edit"}
          </button>
        )}
      </>
    );
  }

  const previewIndex = ids.findIndex(id => id === preview?.id);

  return (
    <div className={styles.dataPanel} data-reorder-active={Boolean(preview) || undefined} ref={list}>
      {modules.map((mod, index) => (
        <Fragment key={mod.id}>
          <ReorderGap index={index} open={openGap === index} />
          <div className={`${styles.row} ${styles.layoutRow}`} data-homepage-section={mod.id}
            {...rowState(mod.id, index)}>
            {renderRow(mod, index)}
          </div>
        </Fragment>
      ))}
      <ReorderGap index={modules.length} open={openGap === modules.length} />
      <span className="sr-only" role="status">{announcement}</span>
      {preview && previewIndex >= 0 && (
        <FloatingReorderRow preview={preview}>
          <div className={styles.row}>{renderRow(modules[previewIndex], previewIndex, true)}</div>
        </FloatingReorderRow>
      )}
    </div>
  );
}
