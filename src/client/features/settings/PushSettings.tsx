import { useEffect, useRef, useState } from 'react';
import { BellRing } from 'lucide-react';
import { Button } from '../../components/primitives';
import { Input, SettingRow, Switch } from '../../components/form';
import { api, ApiError } from '../../lib/api';
import { t } from "../../lib/i18n";
import { useUi } from '../../store/ui';
import type { PushTriggers } from '@shared/types';

const WEEKDAY_LABEL_KEYS = [
    'settings.push_weekday_0',
    'settings.push_weekday_1',
    'settings.push_weekday_2',
    'settings.push_weekday_3',
    'settings.push_weekday_4',
    'settings.push_weekday_5',
    'settings.push_weekday_6',
] as const;

type PushUiState = 'loading' | 'on' | 'off' | 'unsupported' | 'unconfigured';

function pushSupported(): boolean {
    return typeof window !== 'undefined' &&
        'serviceWorker' in navigator &&
        'PushManager' in window &&
        'Notification' in window;
}

function applicationServerKey(publicKey: string): Uint8Array {
    const padded = publicKey.replace(/-/g, '+').replace(/_/g, '/');
    const pad = padded.length % 4 === 0 ? '' : '='.repeat(4 - (padded.length % 4));
    const bin = atob(padded + pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
}

async function currentSubscription(): Promise<PushSubscription | null> {
    const registration = await navigator.serviceWorker.ready;
    return registration.pushManager.getSubscription();
}

/** CKCZ-27: per-device Web Push opt-in. Default off; state lives in the push service, not in user settings. */
export function PushSettings() {
    const toast = useUi((s) => s.toast);
    const [uiState, setUiState] = useState<PushUiState>('loading');
    const [busy, setBusy] = useState(false);
    const [testing, setTesting] = useState(false);
    const [triggers, setTriggers] = useState<PushTriggers | null>(null);
    const [savingTriggers, setSavingTriggers] = useState(false);
    const mountedRef = useRef(true);
    useEffect(() => {
        mountedRef.current = true;
        let cancelled = false;
        void (async () => {
            if (!pushSupported()) {
                if (!cancelled) setUiState('unsupported');
                return;
            }
            try {
                const { configured } = await api.push.vapidKey();
                if (cancelled) return;
                if (!configured) {
                    setUiState('unconfigured');
                    return;
                }
                const existing = await currentSubscription().catch(() => null);
                if (!cancelled) setUiState(existing ? 'on' : 'off');
            } catch {
                if (!cancelled) setUiState('off');
            }
        })();
        return () => {
            cancelled = true;
            mountedRef.current = false;
        };
    }, []);

    // CKCZ-29: trigger switches are per member, so they load independently of
    // this device's subscription state.
    useEffect(() => {
        let cancelled = false;
        void api.push.triggers()
            .then((result) => { if (!cancelled) setTriggers(result.triggers); })
            .catch(() => {});
        return () => { cancelled = true; };
    }, []);

    const fail = (error: unknown) => {
        const description = error instanceof ApiError ? error.message
            : error instanceof Error ? error.message : String(error);
        toast({ title: t("settings.push_failed"), description, tone: 'danger' });
    };

    const setEnabled = (next: boolean) => {
        void (async () => {
            if (busy) return;
            setBusy(true);
            try {
                if (next) {
                    const permission = await Notification.requestPermission();
                    if (permission !== 'granted') {
                        toast({ title: t("settings.push_permission_denied"), tone: 'warning' });
                        return;
                    }
                    const { configured, publicKey } = await api.push.vapidKey();
                    if (!configured || !publicKey) {
                        setUiState('unconfigured');
                        return;
                    }
                    const registration = await navigator.serviceWorker.ready;
                    const subscription = await registration.pushManager.subscribe({
                        userVisibleOnly: true,
                        applicationServerKey: applicationServerKey(publicKey) as BufferSource,
                    });
                    const raw = subscription.toJSON();
                    if (!raw.endpoint || !raw.keys?.p256dh || !raw.keys?.auth) throw new Error('subscription incomplete');
                    // toJSON keys are already base64url, matching the server format.
                    await api.push.subscribe({
                        endpoint: raw.endpoint,
                        keys: { p256dh: raw.keys.p256dh, auth: raw.keys.auth },
                    });
                    if (mountedRef.current) setUiState('on');
                } else {
                    const existing = await currentSubscription().catch(() => null);
                    if (existing?.endpoint) {
                        await api.push.unsubscribe(existing.endpoint).catch(() => ({ ok: true, removed: false }));
                        await existing.unsubscribe().catch(() => false);
                    }
                    if (mountedRef.current) setUiState('off');
                }
            } catch (error) {
                fail(error);
            } finally {
                if (mountedRef.current) setBusy(false);
            }
        })();
    };

    const sendTest = () => {
        void (async () => {
            setTesting(true);
            try {
                const result = await api.push.test();
                if (result.sent > 0) toast({ title: t("settings.push_test_sent"), tone: 'success' });
                else toast({ title: t("settings.push_test_no_subscription"), tone: 'warning' });
            } catch (error) {
                fail(error);
            } finally {
                if (mountedRef.current) setTesting(false);
            }
        })();
    };

    const saveTriggers = (next: PushTriggers) => {
        setTriggers(next);
        setSavingTriggers(true);
        void api.push.putTriggers(next)
            .then((result) => { if (mountedRef.current) setTriggers(result.triggers); })
            .catch(fail)
            .finally(() => { if (mountedRef.current) setSavingTriggers(false); });
    };

    const toggleWorkoutDay = (day: number) => {
        if (!triggers) return;
        const days = triggers.workout.days.includes(day)
            ? triggers.workout.days.filter((value) => value !== day)
            : [...triggers.workout.days, day].sort((a, b) => a - b);
        saveTriggers({ ...triggers, workout: { ...triggers.workout, days } });
    };

    if (uiState === 'loading') return null;
    const note = uiState === 'unsupported' ? t("settings.push_not_supported")
        : uiState === 'unconfigured' ? t("settings.push_not_configured")
        : null;
    return (<>
      <section>
      <SettingRow title={t("settings.push_notifications")} description={note ?? t("settings.push_notifications_description")}>
        <Switch checked={uiState === 'on'} disabled={busy || uiState === 'unsupported' || uiState === 'unconfigured'} onChange={setEnabled} label={t("settings.push_notifications")}/>
      </SettingRow>
      {uiState === 'on' && (<div className="flex justify-end py-2">
        <Button size="sm" variant="secondary" icon={<BellRing size={12}/>} loading={testing} disabled={testing} onClick={sendTest}>{t("settings.push_send_test")}</Button>
      </div>)}
      </section>

      {triggers && (<section className="mt-2 space-y-1">
        <SettingRow title={t("settings.push_triggers")} description={t("settings.push_triggers_description")}>
          <span />
        </SettingRow>
        <SettingRow title={t("settings.push_trigger_distill")} description={t("settings.push_trigger_distill_description")}>
          <Switch checked={triggers.distill} disabled={savingTriggers}
            onChange={(next) => saveTriggers({ ...triggers, distill: next })}
            label={t("settings.push_trigger_distill")}/>
        </SettingRow>
        <SettingRow title={t("settings.push_trigger_lint")} description={t("settings.push_trigger_lint_description")}>
          <Switch checked={triggers.lint} disabled={savingTriggers}
            onChange={(next) => saveTriggers({ ...triggers, lint: next })}
            label={t("settings.push_trigger_lint")}/>
        </SettingRow>
        <SettingRow title={t("settings.push_trigger_workout")} description={t("settings.push_trigger_workout_description")}>
          <Switch checked={triggers.workout.enabled} disabled={savingTriggers}
            onChange={(next) => saveTriggers({ ...triggers, workout: { ...triggers.workout, enabled: next } })}
            label={t("settings.push_trigger_workout")}/>
        </SettingRow>
        {triggers.workout.enabled && (<div className="space-y-3 px-1 py-2">
          <div role="group" aria-label={t("settings.push_trigger_workout_days")} className="flex flex-wrap items-center gap-1.5">
            {WEEKDAY_LABEL_KEYS.map((labelKey, day) => {
              const active = triggers.workout.days.includes(day);
              return (<button
                key={day}
                type="button"
                aria-pressed={active}
                onClick={() => toggleWorkoutDay(day)}
                className={[
                  'flex h-8 min-w-9 items-center justify-center rounded-[var(--r-md)] border px-2 text-[11.5px] transition-[border-color,background-color,box-shadow] duration-[var(--dur-fast)]',
                  active
                    ? 'border-[var(--accent)] bg-[var(--accent-softer)] text-[var(--accent)] shadow-[0_0_0_2px_var(--accent-ring)]'
                    : 'border-[var(--border-default)] bg-[var(--bg-base)] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]',
                ].join(' ')}
              >
                {t(labelKey)}
              </button>);
            })}
          </div>
          <label className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
            <span>{t("settings.push_trigger_workout_time")}</span>
            <Input
              type="time"
              value={triggers.workout.time}
              disabled={savingTriggers}
              className="h-9 w-28 md:h-9"
              onChange={(event) => {
                const time = event.target.value;
                if (!time) return;
                saveTriggers({ ...triggers, workout: { ...triggers.workout, time } });
              }}
            />
          </label>
        </div>)}
      </section>)}
    </>);
}
