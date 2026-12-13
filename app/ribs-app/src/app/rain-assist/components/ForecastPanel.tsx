'use client';

import { MapControlWrapper } from '@mint-ui/map';
import { useState } from 'react';
import { useRecoilValue } from 'recoil';
import styled from 'styled-components';

import { useRadarTimeText } from './RadarTimeLabel';

import { MapControlState } from '../../rain/state/map-controls';
import { PrecipKind, precipKind, precipSubject, precipWord, temperatureAt, useKmaTemperature } from '../../rain/util/kma-temperature';
import { useBackToCloseHook } from '../hook/use-back-to-close-hook';
import { BridgeForecastPayload, BridgeNotificationState, RainAssistBridgeState } from '../hook/use-rain-assist-bridge-hook';
import { bearingDeg, haversineDistanceKm } from '../util/grid-projection';
import { clockAfter, comingFromText, compassText, formatMmh, intensityColor, isStationary } from '../util/rain-format';

interface Tone {
  kicker:string;
  ink:string;
  soft:string;
}

// 카드 머리말과 색은 앱 알림 상태를 따른다 — 본문 문구(알림 message)와 늘 같은 상황을 가리키도록.
const TONES:Record<BridgeNotificationState, Tone> = {
  INCOMING: { kicker: '비 소식', ink: '#A85F00', soft: '#FFF1D6' },
  ACTIVE: { kicker: '지금 비', ink: '#1556C0', soft: '#E3EDFD' },
  STOPPED: { kicker: '비 그침', ink: '#2F7A47', soft: '#E3F4E8' },
  MISSED: { kicker: '지나간 비', ink: '#4A5560', soft: '#EEF1F4' },
  IDLE: { kicker: '비 소식 없음', ink: '#2F7A47', soft: '#E3F4E8' },
};

// 내 위치 예보 기온이 눈(3℃ 이하)·눈/비(4℃) 기온이면 웹이 직접 쓰는 글(머리말·시트 제목)을 그 말로 바꾼다.
// 카드 제목(앱 알림 문구)은 webview-interface.md 약속대로 앱 글을 그대로 둔다.
function kickerFor(state:BridgeNotificationState, kind:PrecipKind):string | undefined {
  if (kind === 'rain') {
    return undefined;
  }
  const word = precipWord(kind);
  const map:Record<BridgeNotificationState, string> = {
    INCOMING: `${word} 소식`,
    ACTIVE: `지금 ${word}`,
    STOPPED: `${word} 그침`,
    MISSED: `지나간 ${word}`,
    IDLE: `${word} 소식 없음`,
  };
  return map[state];
}

function cloudWord(kind:PrecipKind):string {
  if (kind === 'snow') {
    return '눈구름';
  }
  return kind === 'mixed' ? '구름' : '비구름';
}

// 가장 약한 작은 구름이 계산상으로만 내 위를 지나는 중(앱 weakPassing) — 알림 없이 조용한 상태라
// 머리말만 "비 소식 없음" 대신 이걸로 바꾸고, 둘째 줄에 "지나가고 있을 수 있어요"를 쓴다.
const PASSING_TONE = { ink: '#4A6A8A', soft: '#EAF0F6' };

function isWeakPassing(forecast:BridgeForecastPayload | null):boolean {
  return forecast?.forecast.state === 'NONE' && forecast.forecast.weakPassing === true;
}

// 레이더 사진이 이만큼 늦으면 칩에 늦어지고 있다고 표시한다(평소 8~10분 전).
const RADAR_LATE_MINUTES = 15;

const FORECAST_TO_NOTIFICATION:Record<BridgeForecastPayload['forecast']['state'], BridgeNotificationState> = {
  INCOMING: 'INCOMING',
  ACTIVE: 'ACTIVE',
  NONE: 'IDLE',
};

function moveText(target:{ headingDeg:number; speedKmh:number; } | undefined):string {
  if (!target) {
    return '—';
  }
  if (isStationary(target.speedKmh)) {
    return '거의 멈춤';
  }
  return `${comingFromText(target.headingDeg, false)} ${Math.round(target.speedKmh)}km/h`;
}

function targetBlob(forecast:BridgeForecastPayload | null) {
  return forecast?.blobs.find((blob) => blob.isForecastTarget);
}

// 비 없음일 때 둘째 줄: 제목(앱 문구 "주변 구름을 감지하고 있어요")을 되풀이하지 않고, 가장 가까운
// 구름이 어느 쪽 몇 km에 있는지 알려 준다. 지도 이미지 속 위치(observedCentroid)를 쓴다. 앱은 지켜보는
// 범위(반경 150km)에 걸친 구름만 blobs로 보내므로 거리를 다시 자르지 않는다 — 중심이 150km 조금 밖이어도
// "없어요"라고 하면 제목("감지하고 있어요")과 어긋난다.

function nearestCloudText(forecast:BridgeForecastPayload, kind:PrecipKind):string {
  const me = { lat: forecast.userLocation.lat, lng: forecast.userLocation.lon };
  const nearest = forecast.blobs
    .map((blob) => {
      const c = blob.observedCentroid ?? blob.centroid;
      const at = { lat: c.lat, lng: c.lon };
      return { km: haversineDistanceKm(me, at), deg: bearingDeg(me, at) };
    })
    .sort((a, b) => a.km - b.km)[0];
  if (!nearest) {
    return `가까운 ${cloudWord(kind)}이 없어요`;
  }
  return `가장 가까운 ${cloudWord(kind)}은 ${compassText(nearest.deg)} ${Math.max(1, Math.round(nearest.km))}km`;
}

// 카드 둘째 줄: 앱이 보낸 수치를 짧게 풀어 쓴다(본문 문구는 앱 것을 그대로 쓴다).
function cardDetail(forecast:BridgeForecastPayload | null, kind:PrecipKind):string | null {
  if (!forecast) {
    return null;
  }
  const { state, intensityMmh } = forecast.forecast;
  const target = targetBlob(forecast);
  if (state === 'INCOMING' && target) {
    const mmh = intensityMmh ? ` · ${formatMmh(intensityMmh)}mm/h 안팎` : '';
    if (isStationary(target.speedKmh)) {
      return `가까운 ${cloudWord(kind)}이 거의 움직이지 않아요${mmh}`;
    }
    return `${comingFromText(target.headingDeg)} 시속 ${Math.round(target.speedKmh)}km로 다가오는 중${mmh}`;
  }
  if (state === 'ACTIVE' && intensityMmh) {
    return `지금 ${formatMmh(intensityMmh)}mm/h 안팎`;
  }
  if (state === 'NONE' && isWeakPassing(forecast)) {
    return `아주 약한 ${cloudWord(kind)}이 지나가고 있을 수 있어요`;
  }
  if (state === 'NONE') {
    return nearestCloudText(forecast, kind);
  }
  return null;
}

interface SheetHeader {
  kicker:string;
  big:string;
  side:string;
}

function sheetHeader(forecast:BridgeForecastPayload, kind:PrecipKind):SheetHeader {
  const { state, etaMinutes, rainEndMinutes } = forecast.forecast;
  const now = forecast.generatedAtEpochMs;
  if (state === 'INCOMING' && etaMinutes != null) {
    return { kicker: `${precipSubject(kind)} 다가와요`, big: `${etaMinutes}분 뒤`, side: `${clockAfter(now, etaMinutes)}쯤 시작` };
  }
  if (state === 'ACTIVE') {
    const kicker = `지금 ${precipSubject(kind)} 와요`;
    return rainEndMinutes != null
      ? { kicker, big: `${rainEndMinutes}분 뒤 그침`, side: `${clockAfter(now, rainEndMinutes)}쯤 그쳐요` }
      : { kicker, big: '30분 넘게', side: '예보 범위 안에 안 그쳐요' };
  }
  const kicker = isWeakPassing(forecast) ? `아주 약한 ${cloudWord(kind)}만 지나가는 중` : '주변이 맑아요';
  return { kicker, big: kind === 'rain' ? '비 없음' : '눈·비 없음', side: '앞으로 30분' };
}

// 다른 지도 컨트롤(기본 101: 상태 카드, 범례 바, 지도 버튼)보다 위 — 시트와 어두운 배경이 모두를 덮는다.
const SHEET_Z_INDEX = 200;

const BAR_MAX_MMH = 30;

function barHeightPx(mmh:number):number {
  if (mmh <= 0) {
    return 3;
  }
  return Math.round(8 + (48 * Math.min(1, Math.log1p(mmh) / Math.log1p(BAR_MAX_MMH))));
}

// 웹뷰 전용: 위쪽 상태 카드 + 누르면 올라오는 하단 시트(디자인 시안 A+B).
export function ForecastPanel({ bridge }:{ bridge:RainAssistBridgeState; }) {

  const { forecast, notification } = bridge;
  const [ open, setOpen ] = useState(false);
  const radarTime = useRadarTimeText();
  // 뒤로 가기 = 시트 닫기(앱이 꺼지지 않게).
  useBackToCloseHook(open, () => setOpen(false), 'forecast-sheet');

  // 내 위치 예보 기온(기상청 5km 격자, 1℃ 단위). 앱이 보낸 위치를 먼저, 없으면 웹이 잡은 위치.
  const kmaTemperature = useKmaTemperature();
  const { currPosition } = useRecoilValue(MapControlState);
  const here = forecast?.userLocation ?? (currPosition ? { lat: currPosition.lat, lon: currPosition.lng } : null);
  const celsius = kmaTemperature && here ? temperatureAt(kmaTemperature, here.lat, here.lon) : null;
  const kind = precipKind(celsius);

  const toneKey = notification?.state ?? (forecast ? FORECAST_TO_NOTIFICATION[forecast.forecast.state] : 'IDLE');
  const baseTone = TONES[toneKey] ?? TONES.IDLE;
  const kindKicker = kickerFor(toneKey, kind);
  const passing = toneKey === 'IDLE' && isWeakPassing(forecast);
  const kindTone = kindKicker ? { ...baseTone, kicker: kindKicker } : baseTone;
  const tone = passing ? { ...PASSING_TONE, kicker: `약한 ${cloudWord(kind)}` } : kindTone;
  const radarLate = !!radarTime && radarTime.elapsedMinutes >= RADAR_LATE_MINUTES;
  const detail = cardDetail(forecast, kind);
  const canOpen = !!forecast;

  return (
    <>
      <MapControlWrapper positionHorizontal='left' positionVertical='top' width='100%' disablePointerEvent>
        <TopArea>
          <Card type='button' onClick={() => canOpen && setOpen(true)} aria-label='비 소식 자세히 보기' aria-expanded={open} disabled={!canOpen}>
            <CardIcon style={{ background: tone.soft, color: tone.ink }}>
              <svg aria-hidden width='24' height='24' viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' strokeLinejoin='round'>
                <path d='M7 15a4 4 0 0 1-.5-7.97A5.5 5.5 0 0 1 17 8a3.5 3.5 0 0 1 .5 7' />
                {kind === 'snow' && <path d='M9 18.5h.01M13 20.5h.01M17 18.5h.01' strokeWidth='3' />}
                {kind === 'mixed' && (
                  <>
                    <path d='M9 18l-1 2M17 18l-1 2' />
                    <path d='M13 19.5h.01' strokeWidth='3' />
                  </>
                )}
                {kind === 'rain' && <path d='M9 18l-1 2M13 18l-1 2M17 18l-1 2' />}
              </svg>
            </CardIcon>
            <CardText>
              <Kicker style={{ color: tone.ink }}>{tone.kicker}</Kicker>
              <Title $placeholder={!notification}>{notification?.message ?? '비 소식을 불러오는 중이에요'}</Title>
              {detail && <Detail>{detail}</Detail>}
            </CardText>
            {canOpen && (
              <svg aria-hidden width='20' height='20' viewBox='0 0 24 24' fill='none' stroke='#8A949E' strokeWidth='2' strokeLinecap='round' strokeLinejoin='round' style={{ flex: 'none' }}>
                <path d='M6 9l6 6 6-6' />
              </svg>
            )}
          </Card>
          {(radarTime || celsius != null) && (
            <ChipRow>
              {radarTime && (
                <TimeChip $late={radarLate}>
                  {`레이더 ${radarTime.clock} · ${radarTime.elapsedMinutes}분 전${radarLate ? ' · 늦어지는 중' : ''}`}
                </TimeChip>
              )}
              {celsius != null && <TimeChip>{temperatureChipText(celsius)}</TimeChip>}
            </ChipRow>
          )}
        </TopArea>
      </MapControlWrapper>

      {forecast && (
        <MapControlWrapper width='100%' height='100%' zIndex={SHEET_Z_INDEX} disablePointerEvent>
          <Backdrop type='button' aria-label='닫기' tabIndex={open ? 0 : -1} $open={open} onClick={() => setOpen(false)} />
          <Sheet $open={open} aria-hidden={!open}>
            <Handle type='button' aria-label='시트 내리기' tabIndex={open ? 0 : -1} onClick={() => setOpen(false)}>
              <span />
            </Handle>
            <SheetBody forecast={forecast} inkColor={tone.ink} kind={kind} celsius={celsius} />
          </Sheet>
        </MapControlWrapper>
      )}
    </>
  );
}

function SheetBody({ forecast, inkColor, kind, celsius }:{ forecast:BridgeForecastPayload; inkColor:string; kind:PrecipKind; celsius:number | null; }) {

  const header = sheetHeader(forecast, kind);
  const series = forecast.forecast.intensityByMinute;
  const target = targetBlob(forecast);
  const peak = series && series.length > 0 ? Math.max(...series) : forecast.forecast.intensityMmh ?? 0;

  return (
    <>
      <HeaderRow>
        <div>
          <SheetKicker style={{ color: inkColor }}>{header.kicker}</SheetKicker>
          <Big>{header.big}</Big>
        </div>
        <Side>{header.side}</Side>
      </HeaderRow>

      <div>
        <SectionLabel>{celsius != null ? `내 위치 · 앞으로 30분 · 기온 ${formatCelsius(celsius)}` : '내 위치 · 앞으로 30분'}</SectionLabel>
        {series && series.length > 0 ? (
          <>
            <Bars role='img' aria-label={`앞으로 30분 동안 최대 ${formatMmh(peak)}mm/h`}>
              {series.map((mmh, minute) => (
                // eslint-disable-next-line react/no-array-index-key
                <Bar key={minute} style={{ height: `${barHeightPx(mmh)}px`, background: mmh > 0 ? intensityColor(mmh) : '#E3E7EB' }} />
              ))}
            </Bars>
            <Ticks><span>지금</span><span>10분</span><span>20분</span><span>30분</span></Ticks>
          </>
        ) : (
          <Notice>앱을 최신 버전으로 업데이트하면 시간대별 비 세기를 볼 수 있어요.</Notice>
        )}
      </div>

      <Tiles>
        <Tile>
          <TileLabel>가장 셀 때</TileLabel>
          <TileValue>{peak > 0 ? `${formatMmh(peak)}mm/h 안팎` : '—'}</TileValue>
        </Tile>
        <Tile>
          <TileLabel>{`${cloudWord(kind)} 이동`}</TileLabel>
          <TileValue>{moveText(target)}</TileValue>
        </Tile>
      </Tiles>
    </>
  );
}

function formatCelsius(celsius:number):string {
  return `${Math.round(celsius)}℃`;
}

// 기온별 옷차림(사용자 기준). 위에서부터 처음 맞는 구간.
const OUTFITS:[number, string][] = [
  [ -5, '두꺼운 패딩' ],
  [ 5, '패딩' ],
  [ 10, '얇은 패딩' ],
  [ 20, '자켓' ],
  [ 23, '긴팔옷' ],
  [ 30, '반팔' ],
];

function outfitText(celsius:number):string {
  const rounded = Math.round(celsius);
  const outfit = OUTFITS.find(([ max ]) => rounded <= max)?.[1];
  // 30℃ 넘으면 더 벗을 옷이 없어 옷차림 대신 주의 문구.
  return outfit ? `${outfit} 추천` : '폭염 주의';
}

function temperatureChipText(celsius:number):string {
  return `기온 ${formatCelsius(celsius)} · ${outfitText(celsius)}`;
}

const ChipRow = styled.div({ display: 'flex', flexWrap: 'wrap', gap: '6px' });

const TopArea = styled.div({
  padding: '12px 12px 0',
  display: 'flex',
  flexDirection: 'column',
  alignItems: 'flex-start',
  gap: '8px',
  boxSizing: 'border-box',
  width: '100%',
});

const Card = styled.button({
  pointerEvents: 'auto',
  width: '100%',
  display: 'flex',
  alignItems: 'center',
  gap: '14px',
  padding: '14px 12px 14px 16px',
  border: 'none',
  borderRadius: '20px',
  background: '#FFFFFF',
  boxShadow: '0 6px 24px rgba(21, 32, 43, 0.14)',
  textAlign: 'left',
  color: '#15202B',
  font: 'inherit',
  cursor: 'pointer',
  '&:disabled': { cursor: 'default' },
});

const CardIcon = styled.div({
  width: '44px',
  height: '44px',
  flex: 'none',
  borderRadius: '14px',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
});

const CardText = styled.div({ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '3px' });

const Kicker = styled.div({ fontSize: '13px', fontWeight: 700 });

const Title = styled.div<{ $placeholder:boolean; }>(({ $placeholder }) => ({
  fontSize: '19px',
  fontWeight: 800,
  letterSpacing: '-0.3px',
  lineHeight: 1.3,
  // 좁은 화면(폴드 커버 등)에서 "있어/요"처럼 낱말 가운데서 끊기지 않게 낱말 단위로 줄바꿈.
  wordBreak: 'keep-all',
  color: $placeholder ? '#8A949E' : '#15202B',
}));

const Detail = styled.div({ fontSize: '13px', color: '#4A5560', lineHeight: 1.45, wordBreak: 'keep-all' });

const TimeChip = styled.div<{ $late?:boolean; }>(({ $late }) => ({
  background: $late ? 'rgba(255, 241, 214, 0.95)' : 'rgba(255, 255, 255, 0.92)',
  borderRadius: '999px',
  padding: '5px 11px',
  fontSize: '12px',
  color: $late ? '#A85F00' : '#4A5560',
  fontWeight: $late ? 600 : 400,
  boxShadow: '0 1px 4px rgba(21, 32, 43, 0.12)',
}));

const Backdrop = styled.button<{ $open:boolean; }>(({ $open }) => ({
  position: 'absolute',
  inset: 0,
  border: 'none',
  padding: 0,
  background: 'rgba(21, 32, 43, 0.32)',
  opacity: $open ? 1 : 0,
  pointerEvents: $open ? 'auto' : 'none',
  transition: 'opacity 240ms ease',
}));

const Sheet = styled.div<{ $open:boolean; }>(({ $open }) => ({
  position: 'absolute',
  left: 0,
  right: 0,
  bottom: 0,
  maxHeight: '80%',
  overflowY: 'auto',
  boxSizing: 'border-box',
  padding: '4px 20px 28px',
  display: 'flex',
  flexDirection: 'column',
  gap: '18px',
  background: '#FFFFFF',
  borderRadius: '28px 28px 0 0',
  boxShadow: '0 -8px 30px rgba(21, 32, 43, 0.16)',
  color: '#15202B',
  pointerEvents: $open ? 'auto' : 'none',
  transform: $open ? 'translateY(0)' : 'translateY(110%)',
  transition: 'transform 300ms cubic-bezier(0.2, 0.8, 0.2, 1)',
}));

const Handle = styled.button({
  alignSelf: 'center',
  width: '64px',
  height: '28px',
  border: 'none',
  background: 'transparent',
  padding: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  cursor: 'pointer',
  span: { width: '40px', height: '5px', borderRadius: '3px', background: '#D5DADF' },
});

const HeaderRow = styled.div({ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: '12px' });

const SheetKicker = styled.div({ fontSize: '14px', fontWeight: 700 });

const Big = styled.div({ fontSize: '32px', fontWeight: 800, letterSpacing: '-0.8px', lineHeight: 1.2 });

const Side = styled.div({ fontSize: '13px', color: '#4A5560', textAlign: 'right', lineHeight: 1.5 });

const SectionLabel = styled.div({ fontSize: '12px', fontWeight: 700, color: '#4A5560', marginBottom: '8px' });

const Bars = styled.div({
  height: '60px',
  display: 'flex',
  alignItems: 'flex-end',
  gap: '2px',
  borderBottom: '1px solid #E3E7EB',
});

const Bar = styled.div({ flex: 1, borderRadius: '2px 2px 0 0' });

const Ticks = styled.div({ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: '#4A5560', marginTop: '6px' });

const Notice = styled.div({ fontSize: '13px', color: '#4A5560', background: '#F4F6F8', borderRadius: '12px', padding: '12px 14px' });

const Tiles = styled.div({ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '10px' });

const Tile = styled.div({ background: '#F4F6F8', borderRadius: '16px', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: '2px' });

const TileLabel = styled.div({ fontSize: '12px', color: '#4A5560' });

const TileValue = styled.div({ fontSize: '17px', fontWeight: 800 });