import { type ReactNode } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextStyle,
  type ViewStyle,
} from "react-native";
import { SymbolView, type AppSymbolName, type SFSymbol } from "../../components/ui/AppSymbol";
import { CoreMark, CoreStar } from "./CoreMark";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  flattenThemeColor,
  themeColorWithAlpha,
  themeColorWithContrast,
  type MobileThemeVariables,
} from "../../lib/mobileTheme";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { NativeCompanionArt } from "../threads/NativeCompanionArt";
import {
  getCompanionCatalogModel,
  resolveCompanionEffort,
  resolveCompanionIdentity,
  type CompanionFrame,
} from "@t3tools/client-runtime/composer-companions";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useEnvironmentServerConfig } from "../../state/entities";
import { sakuga } from "./coreAppearance";
import { needsReply } from "./coreWorkspaceModel";

function projectColors(colors: MobileThemeVariables, dark: boolean, styled: boolean) {
  const ink = sakuga(dark);
  const card = colors["--color-card"];
  const background = colors["--color-sheet-solid"];
  const focus = colors["--color-focus"];
  const tint = (alpha: number) => flattenThemeColor(themeColorWithAlpha(focus, alpha), card);
  const pale = tint(dark ? 0.14 : 0.09);
  const surfaces = [card, background, pale];
  return {
    dark,
    styled,
    ink,
    border: colors["--color-border"],
    shadow: dark ? undefined : "0px 2px 8px rgba(0,0,0,0.035)",
    background,
    card,
    text: colors["--color-foreground"],
    muted: colors["--color-foreground-secondary"],
    subtle: colors["--color-foreground-muted"],
    line: colors["--color-border"],
    fill: colors["--color-secondary"],
    action: colors["--color-primary-text"],
    pale,
    accent: colors["--color-prominent-action"],
    onAccent: colors["--color-prominent-action-foreground"],
    green: themeColorWithContrast(dark ? "#64D9AD" : "#087852", surfaces),
    amber: themeColorWithContrast(colors["--color-warning-foreground"], surfaces),
    hot: themeColorWithContrast(colors["--color-danger-foreground"], surfaces),
    hero: tint(dark ? 0.07 : 0.05),
    rim: tint(dark ? 0.32 : 0.23),
  };
}
const classicPalette = new WeakMap<MobileThemeVariables, ReturnType<typeof projectColors>>();
const styledPalette = new WeakMap<MobileThemeVariables, ReturnType<typeof projectColors>>();
export function useCoreTheme() {
  const { colors, colorScheme, styled } = useControlTheme();
  const palettes = styled ? styledPalette : classicPalette;
  const cached = palettes.get(colors);
  if (cached) return cached;
  const palette = projectColors(colors, colorScheme === "dark", styled);
  palettes.set(colors, palette);
  return palette;
}
export const ui = StyleSheet.create({
  row: { flexDirection: "row", alignItems: "center", gap: 10 },
  grow: { flex: 1, minWidth: 0 },
  center: { alignItems: "center", justifyContent: "center" },
  name: { fontSize: 17, fontWeight: "600", lineHeight: 23, letterSpacing: -0.3 },
  body: { fontSize: 15, lineHeight: 22 },
  meta: { fontSize: 13, lineHeight: 19 },
  title: { fontSize: 26, fontWeight: "700", letterSpacing: -0.7, lineHeight: 34 },
  caption: { fontSize: 12, fontWeight: "600", lineHeight: 17 },
  box: {
    borderRadius: 20,
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
    overflow: "hidden",
  },
  stack: { gap: 12 },
  inset: { padding: 16, gap: 10 },
});
export function Brand() {
  const c = useCoreTheme();
  return (
    <View style={[ui.row, { gap: 8 }]}>
      <CoreMark color={c.styled ? c.ink.ink : c.text} size={23} />
      <Text
        style={{
          color: c.styled ? c.ink.ink : c.text,
          fontSize: 25,
          fontWeight: "800",
          letterSpacing: -1,
          fontStyle: c.styled ? "italic" : "normal",
        }}
      >
        Core
      </Text>
      {c.styled ? (
        <View style={{ transform: [{ rotate: "12deg" }], alignSelf: "flex-start", marginLeft: -3 }}>
          <CoreStar size={16} color={c.ink.star} />
        </View>
      ) : null}
    </View>
  );
}
type CoreGlyph = Extract<SFSymbol, AppSymbolName>;
export function Glyph({
  name,
  size = 18,
  color,
}: {
  name: CoreGlyph;
  size?: number;
  color?: string | undefined;
}) {
  const c = useCoreTheme();
  return <SymbolView name={name} size={size} tintColor={color ?? c.text} weight="medium" />;
}
export function Avatar({ thread, size = 36 }: { thread: EnvironmentThreadShell; size?: number }) {
  const config = useEnvironmentServerConfig(thread.environmentId);
  const selection = thread.modelSelection;
  const catalog = getCompanionCatalogModel(selection, config?.providers);
  const identity = resolveCompanionIdentity(selection, catalog);
  const c = useCoreTheme();
  const frame: CompanionFrame = needsReply(thread)
    ? "waiting"
    : thread.runtime?.activeRunId
      ? "working"
      : "idle";
  if (!identity)
    return (
      <View
        style={[
          ui.center,
          { height: size, width: size, borderRadius: size * 0.32, backgroundColor: c.fill },
        ]}
      >
        <Glyph name="bubble.left.and.bubble.right" size={size * 0.49} color={c.muted} />
      </View>
    );
  return (
    <NativeCompanionArt
      identity={identity}
      frame={frame}
      effort={resolveCompanionEffort(selection, catalog)}
      size={size}
    />
  );
}
export function Touch({
  label,
  onPress,
  disabled = false,
  style,
  children,
  selected,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean | undefined;
  style?: ViewStyle | undefined;
  children: ReactNode;
  selected?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, ...(selected !== undefined ? { selected } : {}) }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [style, { opacity: disabled ? 0.43 : pressed ? 0.58 : 1 }]}
    >
      {children}
    </Pressable>
  );
}
export function IconButton({
  name,
  label,
  onPress,
  disabled,
  tint,
}: {
  name: CoreGlyph;
  label: string;
  onPress: () => void;
  disabled?: boolean | undefined;
  tint?: string;
}) {
  return (
    <Touch
      label={label}
      disabled={disabled}
      onPress={onPress}
      style={{ width: 44, height: 44, ...ui.center }}
    >
      <Glyph name={name} size={21} color={tint} />
    </Touch>
  );
}
export function Action({
  title,
  icon,
  onPress,
  disabled,
  primary = false,
  compact = false,
  destructive = false,
}: {
  title: string;
  icon?: CoreGlyph;
  onPress: () => void;
  disabled?: boolean | undefined;
  primary?: boolean;
  compact?: boolean;
  destructive?: boolean;
}) {
  const c = useCoreTheme();
  const color = primary ? c.onAccent : destructive ? c.hot : c.action;
  return (
    <Touch
      label={title}
      onPress={onPress}
      disabled={disabled}
      style={{
        ...ui.row,
        justifyContent: "center",
        gap: 7,
        minHeight: compact ? 44 : 50,
        paddingHorizontal: compact ? 13 : 18,
        paddingVertical: 8,
        backgroundColor: primary ? c.accent : c.fill,
        borderRadius: 32,
      }}
    >
      {icon ? <Glyph name={icon} color={color} size={compact ? 15 : 18} /> : null}
      <Text style={{ color, fontSize: compact ? 14 : 16, fontWeight: "600", flexShrink: 1 }}>
        {title}
      </Text>
    </Touch>
  );
}
export function Group({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const c = useCoreTheme();
  return (
    <View
      style={[
        ui.box,
        { backgroundColor: c.card, borderColor: c.border },
        { boxShadow: c.shadow },
        style,
      ]}
    >
      {children}
    </View>
  );
}
export function Rule() {
  const c = useCoreTheme();
  return (
    <View
      style={{ height: StyleSheet.hairlineWidth, backgroundColor: c.line, marginHorizontal: 16 }}
    />
  );
}
export function Section({
  title,
  action,
  onPress,
}: {
  title: string;
  action?: string | undefined;
  onPress?: () => void;
}) {
  const c = useCoreTheme();
  return (
    <View style={[ui.row, { minHeight: 44, marginTop: 6, paddingHorizontal: 3 }]}>
      <Text accessibilityRole="header" style={[ui.name, ui.grow, { color: c.text, fontSize: 18 }]}>
        {title}
      </Text>
      {onPress && action ? (
        <Touch onPress={onPress} label={action} style={{ ...ui.row, minHeight: 44, gap: 4 }}>
          <Text style={{ fontSize: 14, fontWeight: "500", color: c.action }}>{action}</Text>
          <Glyph name="chevron.right" size={11} color={c.action} />
        </Touch>
      ) : null}
    </View>
  );
}
export function Badge({ text, color }: { text: string; color?: string }) {
  const c = useCoreTheme();
  return <Text style={[ui.caption, { color: color ?? c.action }]}>{text}</Text>;
}
export function Row({
  title,
  detail,
  icon,
  leading,
  trailing,
  onPress,
  label,
  disabled = false,
  lines = 2,
  titleStyle,
}: {
  title: string;
  detail?: string | undefined;
  icon?: CoreGlyph;
  leading?: ReactNode;
  trailing?: ReactNode;
  onPress: () => void;
  label?: string;
  disabled?: boolean | undefined;
  lines?: number;
  titleStyle?: TextStyle;
}) {
  const c = useCoreTheme();
  return (
    <Touch
      label={label ?? [title, detail].filter(Boolean).join("，")}
      onPress={onPress}
      disabled={disabled}
      style={{ ...ui.row, gap: 13, minHeight: 54, paddingHorizontal: 16, paddingVertical: 13 }}
    >
      {leading ?? (icon ? <Glyph name={icon} size={20} color={c.action} /> : null)}
      <View style={[ui.grow, { gap: 3 }]}>
        <Text
          style={[ui.name, { color: c.text, fontSize: 16, fontWeight: "500" }, titleStyle]}
          numberOfLines={lines}
        >
          {title}
        </Text>
        {detail ? (
          <Text numberOfLines={2} style={[ui.meta, { color: c.muted }]}>
            {detail}
          </Text>
        ) : null}
      </View>
      {trailing ?? <Glyph name="chevron.right" size={13} color={c.subtle} />}
    </Touch>
  );
}
export function Notice({
  title,
  detail,
  action,
  onPress,
  loading,
  icon,
}: {
  title: string;
  detail?: string | undefined;
  action?: string | undefined;
  onPress?: (() => void) | undefined;
  loading?: boolean;
  icon?: CoreGlyph;
}) {
  const c = useCoreTheme();
  return (
    <View style={[ui.center, { paddingHorizontal: 20, paddingVertical: 24, gap: 7 }]}>
      {loading ? (
        <ActivityIndicator color={c.action} />
      ) : icon ? (
        <Glyph name={icon} size={25} color={c.subtle} />
      ) : null}
      <Text style={[ui.body, { fontWeight: "600", color: c.text, textAlign: "center" }]}>
        {title}
      </Text>
      {detail ? (
        <Text style={[ui.meta, { color: c.muted, textAlign: "center" }]}>{detail}</Text>
      ) : null}
      {onPress && action ? <Action compact title={action} onPress={onPress} /> : null}
    </View>
  );
}
export function QueryState({ query }: { query: { error: string | null; refresh: () => void } }) {
  return query.error ? (
    <Notice title="未能从电脑读取" detail={query.error} action="重试" onPress={query.refresh} />
  ) : (
    <Notice loading title="正在读取项目…" />
  );
}
export function Search({
  value,
  onChange,
  placeholder,
  maxLength = 240,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  maxLength?: number;
}) {
  const c = useCoreTheme();
  return (
    <View
      style={[
        ui.row,
        { borderRadius: 24, backgroundColor: c.fill, paddingHorizontal: 15, minHeight: 44 },
      ]}
    >
      <Glyph name="magnifyingglass" size={16} color={c.subtle} />
      <TextInput
        accessibilityLabel={placeholder}
        value={value}
        maxLength={maxLength}
        placeholder={placeholder}
        autoCorrect={false}
        autoCapitalize="none"
        clearButtonMode="while-editing"
        placeholderTextColor={c.subtle}
        onChangeText={onChange}
        style={[ui.grow, { fontSize: 16, minHeight: 44, color: c.text }]}
        returnKeyType="search"
      />
    </View>
  );
}
export function Filter<T extends string>({
  options,
  selected,
  onSelect,
  disabled,
}: {
  options: ReadonlyArray<readonly [T, string]>;
  selected: T;
  onSelect: (v: T) => void;
  disabled?: boolean;
}) {
  const c = useCoreTheme();
  return (
    <ScrollView
      horizontal
      style={{ flexGrow: 0, flexShrink: 0 }}
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ gap: 6 }}
    >
      {options.map(([id, label]) => (
        <Touch
          key={id}
          selected={id === selected}
          disabled={disabled}
          label={label}
          onPress={() => onSelect(id)}
          style={{ ...ui.center, minHeight: 44 }}
        >
          <View
            style={{
              paddingHorizontal: 14,
              paddingVertical: 8,
              borderRadius: 20,
              backgroundColor: id === selected ? c.text : c.fill,
            }}
          >
            <Text
              style={{
                color: id === selected ? c.background : c.muted,
                fontSize: 14,
                fontWeight: "600",
              }}
            >
              {label}
            </Text>
          </View>
        </Touch>
      ))}
    </ScrollView>
  );
}

export function Sheet({
  embedded,
  title,
  close,
  children,
  back,
  preventDismiss,
  save,
}: {
  embedded?: boolean | undefined;
  title: string;
  close: () => void;
  children: ReactNode;
  back?: (() => void) | undefined;
  preventDismiss?: boolean;
  save?: { label: string; disabled: boolean; submit: () => void } | undefined;
}) {
  const c = useCoreTheme();
  const insets = useSafeAreaInsets();
  const content = (
    <KeyboardAvoidingView
      behavior="padding"
      style={{
        flex: 1,
        backgroundColor: c.background,
        paddingTop: !embedded && Platform.OS === "android" ? insets.top : 0,
      }}
    >
      <View style={[ui.row, { paddingHorizontal: 10, paddingTop: 10, paddingBottom: 6 }]}>
        {back ? (
          <IconButton name="chevron.left" label="返回" onPress={back} />
        ) : save ? (
          <IconButton name="xmark.circle.fill" tint={c.subtle} label="关闭" onPress={close} />
        ) : (
          <View style={{ width: 44 }} />
        )}
        <Text
          accessibilityRole="header"
          numberOfLines={1}
          style={[ui.grow, ui.name, { textAlign: "center", color: c.text }]}
        >
          {title}
        </Text>
        {save ? (
          <Touch
            label={save.label}
            onPress={save.submit}
            disabled={save.disabled}
            style={{ ...ui.center, minWidth: 48, minHeight: 44 }}
          >
            <Text style={[ui.name, { color: c.action }]}>保存</Text>
          </Touch>
        ) : (
          <IconButton name="xmark.circle.fill" tint={c.subtle} label="关闭" onPress={close} />
        )}
      </View>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        automaticallyAdjustContentInsets={false}
        contentContainerStyle={{
          padding: 18,
          gap: 12,
          paddingBottom: Math.max(32, insets.bottom + 18),
        }}
      >
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
  if (embedded) return content;
  return (
    <Modal
      presentationStyle="pageSheet"
      statusBarTranslucent
      navigationBarTranslucent
      animationType="slide"
      visible
      onRequestClose={back ?? close}
      allowSwipeDismissal={!preventDismiss}
    >
      {content}
    </Modal>
  );
}
export function Pager({
  offset,
  next,
  total,
  previous,
  more,
}: {
  offset: number;
  next: number | null;
  total: number;
  previous: () => void;
  more: (offset: number) => void;
}) {
  const c = useCoreTheme();
  if (!offset && next === null) return null;
  return (
    <View style={[ui.row, { justifyContent: "space-between", paddingVertical: 10 }]}>
      <Action compact disabled={!offset} title="上一页" onPress={previous} />
      <Text style={[ui.meta, { color: c.muted }]}>
        {offset + 1}–{next ?? total} / {total}
      </Text>
      <Action
        compact
        disabled={next === null}
        title="下一页"
        onPress={() => {
          if (next !== null) more(next);
        }}
      />
    </View>
  );
}
