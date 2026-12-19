import type { ReactNode } from "react";
import { Brain, FolderGit2, Gitlab, GitPullRequest, History, LayoutDashboard, Layers3, Package, Server, type LucideIcon } from "lucide-react";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

/** Shared class fragments so pages keep one visual language. */
export const MUTED = "text-muted-foreground text-xs";
export const ROW = "flex items-center gap-2";
export const CARD_GRID =
  "grid gap-4 sm:grid-cols-2 xl:grid-cols-3 3xl:grid-cols-4";

/** Navigation entries in page-index order. */
export const NAV_ITEMS: [string, LucideIcon][] = [
  ["项目", FolderGit2],
  ["审查策略", Layers3],
  ["审查记录", History],
  ["Skill 包", Package],
  ["模型配置", Server],
  ["GitLab 实例", Gitlab],
  ["合并请求", GitPullRequest],
  ["首页", LayoutDashboard],
  ["审查记忆", Brain],
];

/** Sidebar groups listing page indexes for scannability. */
export const NAV_GROUPS: [string, number[]][] = [
  ["工作台", [7, 0, 6, 1, 2, 8]],
  ["资源", [3, 5]],
  ["AI 配置", [4]],
];

export interface ChoiceProps {
  value: string | number;
  items: readonly string[];
  change: (value: string) => void;
  label: string;
}

export function Choice({ value, items, change, label }: ChoiceProps) {
  return (
    <Select value={String(value)} onValueChange={change}>
      <SelectTrigger className="w-full" aria-label={label}>
        <SelectValue placeholder="请选择" />
      </SelectTrigger>
      <SelectContent>
        {items.map((item, i) => (
          <SelectItem key={item + i} value={String(i)}>
            {item}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function Field({
  name,
  children,
}: {
  name: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-2 min-w-0">
      <Label>{name}</Label>
      {children}
    </div>
  );
}
