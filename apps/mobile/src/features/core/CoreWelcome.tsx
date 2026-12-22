import { environmentCatalog } from "../../connection/catalog";
import { useEnvironmentQuery } from "../../state/query";
import { localizeMobileString } from "../../i18n/mobileStrings";
import { useNavigation } from "@react-navigation/native";
import { Platform, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { resolveCompanionIdentity } from "@t3tools/client-runtime/composer-companions";
import { CoreMark } from "./CoreMark";
import { NativeCompanionArt } from "../threads/NativeCompanionArt";
import { type WorkspaceState } from "../../state/workspaceModel";
import { openSettings } from "../settings/settings-navigation";
import { deriveHomeEmptyState } from "../home/home-empty-state";
import {
  Action,
  Brand,
  Glyph,
  Group,
  IconButton,
  Notice,
  Row,
  Rule,
  ui,
  useCoreTheme,
} from "./CoreUI";

function PairingArt() {
  const c = useCoreTheme();
  const companion = resolveCompanionIdentity({ model: "gpt-6-astra" });
  const friend = resolveCompanionIdentity({ model: "claude-opus-4-7" });
  return (
    <View accessible={false} style={{ alignSelf: "center", width: 284, height: 166 }}>
      <View
        style={{
          position: "absolute",
          left: 30,
          top: 23,
          width: 197,
          height: 124,
          borderRadius: 15,
          padding: 5,
          backgroundColor: c.text,
        }}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: c.card,
            borderRadius: 10,
            overflow: "hidden",
            flexDirection: "row",
          }}
        >
          <View
            style={{
              width: 48,
              backgroundColor: c.fill,
              paddingHorizontal: 7,
              paddingTop: 9,
              gap: 10,
            }}
          >
            <View style={{ flexDirection: "row", gap: 3 }}>
              {[0, 1, 2].map((i) => (
                <View
                  key={i}
                  style={{
                    width: 4,
                    height: 4,
                    borderRadius: 3,
                    backgroundColor: c.subtle,
                    opacity: 0.57,
                  }}
                />
              ))}
            </View>
            {[1, 2, 3, 4, 5].map((i) => (
              <View
                key={i}
                style={{
                  height: 4,
                  borderRadius: 3,
                  backgroundColor: i === 2 ? c.action : c.line,
                  width: i % 2 ? 27 : 34,
                }}
              />
            ))}
          </View>
          <View style={[ui.center, ui.grow, { paddingRight: 8 }]}>
            <CoreMark color={c.text} size={33} />
          </View>
        </View>
      </View>
      <View
        style={{
          position: "absolute",
          left: 13,
          top: 146,
          width: 231,
          height: 8,
          backgroundColor: c.text,
          borderBottomLeftRadius: 12,
          borderBottomRightRadius: 12,
        }}
      />
      <View
        style={{
          position: "absolute",
          left: 197,
          top: 55,
          width: 55,
          height: 106,
          borderRadius: 13,
          padding: 3,
          backgroundColor: c.text,
          borderWidth: 2,
          borderColor: c.background,
        }}
      >
        <View style={[ui.center, ui.grow, { backgroundColor: c.pale, borderRadius: 9 }]}>
          <View
            style={{
              position: "absolute",
              top: 4,
              width: 15,
              height: 4,
              borderRadius: 4,
              backgroundColor: c.text,
            }}
          />
          <CoreMark color={c.action} size={19} />
        </View>
      </View>
      {companion ? (
        <View style={{ position: "absolute", bottom: 11, left: 6 }}>
          <NativeCompanionArt identity={companion} size={70} frame="idle" effort="balanced" />
        </View>
      ) : null}
      {friend ? (
        <View style={{ position: "absolute", bottom: 103, right: 37 }}>
          <NativeCompanionArt identity={friend} size={53} frame="hover" effort="light" />
        </View>
      ) : null}
    </View>
  );
}

export function CoreWelcome({
  state,
  settings,
  allChats,
}: {
  state: WorkspaceState;
  settings: () => void;
  allChats: () => void;
}) {
  const c = useCoreTheme();
  const nav = useNavigation();
  const insets = useSafeAreaInsets();
  const environments = () => openSettings(nav, "SettingsEnvironments");
  const add = () => nav.navigate("SettingsEnvironmentNew");
  const catalog = useEnvironmentQuery(environmentCatalog.catalogAtom);
  const catalogFailed = state.isLoadingConnections && catalog.error !== null && !catalog.isPending;
  const empty = deriveHomeEmptyState(state, 0, catalogFailed);
  const paired = state.hasConnections;
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: c.background,
        paddingTop: insets.top,
        paddingLeft: insets.left,
        paddingRight: insets.right,
      }}
    >
      <View
        style={[
          ui.row,
          { paddingLeft: 22, paddingRight: 12, height: 54, justifyContent: "space-between" },
        ]}
      >
        <Brand />
        <IconButton name="gearshape" label="设置" onPress={settings} />
      </View>
      <ScrollView
        contentInsetAdjustmentBehavior="never"
        contentContainerStyle={{
          flexGrow: 1,
          paddingTop: 10,
          paddingHorizontal: 24,
          paddingBottom: Math.max(24, insets.bottom + 86),
          gap: 24,
          justifyContent: "space-between",
        }}
      >
        <View style={{ flexGrow: 1, justifyContent: "center", alignItems: "center", gap: 20 }}>
          <PairingArt />
          <View style={{ gap: 9, alignItems: "center" }}>
            <Text
              accessibilityRole="header"
              style={[ui.title, { color: c.text, textAlign: "center" }]}
            >
              {paired
                ? state.hasReadyEnvironment
                  ? "打开电脑上的项目"
                  : "连接你的电脑"
                : "把 Core 带在身边"}
            </Text>
            <Text style={[ui.body, { color: c.muted, textAlign: "center" }]}>
              {paired ? empty.detail : "接着聊电脑上的对话，\n查看任务与项目文件。"}
            </Text>
          </View>
        </View>
        {catalogFailed ? (
          <Notice
            title={localizeMobileString(empty.title)}
            detail={localizeMobileString(empty.detail)}
            action="重试"
            onPress={catalog.refresh}
          />
        ) : empty.loading ? (
          <Notice title={state.isLoadingConnections ? "正在读取连接…" : "正在连接…"} loading />
        ) : paired ? (
          <Group>
            {state.hasReadyEnvironment ? (
              <>
                <Row
                  title="添加项目"
                  icon="folder.badge.plus"
                  onPress={() => nav.navigate("AddProject")}
                />
                <Rule />
              </>
            ) : null}
            <Row title="所有对话" icon="bubble.left.and.bubble.right" onPress={allChats} />
            <Rule />
            <Row title="管理电脑连接" icon="desktopcomputer" onPress={environments} />
          </Group>
        ) : (
          <>
            <Group style={{ paddingHorizontal: 18, paddingVertical: 17, gap: 16 }}>
              {(
                [
                  [
                    "desktopcomputer",
                    "在 Mac 上打开 Core",
                    "进入「设置 → 设备共享与访问」，开启网络访问并创建配对链接。",
                  ],
                  [
                    "qrcode.viewfinder",
                    Platform.OS === "android" ? "用安卓手机配对" : "用 iPhone 配对",
                    "同一 Wi-Fi 下扫 Core 的二维码。使用蜂窝网络时，扫 Mac 上「外网配对」生成的二维码。",
                  ],
                ] as const
              ).map(([icon, title, detail]) => (
                <View style={[ui.row, { gap: 14, alignItems: "flex-start" }]} key={title}>
                  <View style={{ paddingTop: 3 }}>
                    <Glyph name={icon} color={c.action} size={21} />
                  </View>
                  <View style={[ui.grow, { gap: 3 }]}>
                    <Text style={[ui.name, { color: c.text, fontSize: 16 }]}>{title}</Text>
                    <Text style={[ui.meta, { color: c.muted }]}>{detail}</Text>
                  </View>
                </View>
              ))}
            </Group>
            <View style={{ gap: 11 }}>
              <Action title="连接我的电脑" icon="qrcode.viewfinder" primary onPress={add} />
              <Text style={[ui.meta, { color: c.muted, textAlign: "center" }]}>
                文件与模型留在电脑上，使用时请保持 Core 运行。
              </Text>
            </View>
          </>
        )}
      </ScrollView>
    </View>
  );
}
