import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useParams, Link } from 'react-router-dom';
import { Transformer } from 'markmap-lib';
import { Markmap } from 'markmap-view';
import {
  findTimedQuestion,
  lecturePlayerMode,
  partitionPracticeQuestions,
  questionPlaybackTime,
  savedPositionReachedEnd,
} from './classroomPractice';
import { lectureDetailCache } from './lectureDetailCache';
import { findActiveKnowledgePoint } from './knowledgePlayback';
import assistantUniversityMark from './assistant-university-mark.png';

const API_URL = 'http://127.0.0.1:8000';
const LECTURE_DETAIL_CACHE_TTL_MS = 60_000;
const COMPLETION_THRESHOLD = 0.8;
const PAUSE_HELP_DELAY_MS = 30000;
const PLAYER_STATE = { ENDED: 0, PLAYING: 1, PAUSED: 2 };
const CHAT_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_CHAT_IMAGE_BYTES = 4 * 1024 * 1024;

function TypingDots() {
  return (
    <span className="assistant-typing" aria-hidden="true">
      {[0, 1, 2].map(index => (
        <span key={index} style={{ animationDelay: `${index * 0.16}s` }} />
      ))}
    </span>
  );
}

function readChatImage(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('無法讀取圖片，請重新選取'));
    reader.readAsDataURL(file);
  });
}

// =====================================================================
// 工具函式
// =====================================================================

function convertLegacyMindmapToMarkdown(node, depth = 1) {
  if (!node) return '';
  const heading = depth <= 2
    ? `${'#'.repeat(depth)} ${node.title || '未命名節點'}`
    : `${'  '.repeat(depth - 3)}- ${node.title || '未命名節點'}`;
  const description = node.description
    ? `\n${'  '.repeat(Math.max(depth - 2, 0))}- ${node.description}`
    : '';
  const children = (node.children || [])
    .map(child => convertLegacyMindmapToMarkdown(child, depth + 1))
    .filter(Boolean)
    .join('\n');
  return [heading + description, children].filter(Boolean).join('\n');
}

function timeToSeconds(timeStr) {
  if (timeStr === null || timeStr === undefined || timeStr === '') return 0;
  if (typeof timeStr === 'number') return Number.isFinite(timeStr) ? timeStr : 0;
  const normalized = String(timeStr).trim();
  if (/^\d+(\.\d+)?$/.test(normalized)) return Number(normalized);
  const parts = normalized.split(':').map(Number);
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function formatVideoTime(value) {
  const totalSeconds = Math.max(0, Math.floor(timeToSeconds(value)));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
    : `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function extractYouTubeVideoId(rawUrl) {
  if (!rawUrl) return '';
  try {
    const url = new URL(rawUrl);
    const hostname = url.hostname.replace(/^www\./, '');
    if (hostname === 'youtu.be') {
      return url.pathname.split('/').filter(Boolean)[0] || '';
    }

    const watchId = url.searchParams.get('v');
    if (watchId) return watchId;

    const pathParts = url.pathname.split('/').filter(Boolean);
    const videoPathIndex = pathParts.findIndex(part => ['embed', 'shorts', 'live'].includes(part));
    if (videoPathIndex >= 0) {
      return pathParts[videoPathIndex + 1] || '';
    }
  } catch (e) {
    const match = String(rawUrl).match(/(?:v=|youtu\.be\/|embed\/|shorts\/|live\/)([A-Za-z0-9_-]{11})/);
    return match?.[1] || '';
  }
  return '';
}

function mergeSegments(segments) {
  if (segments.length === 0) return [];
  const sorted = [...segments].sort((a, b) => a.start - b.start);
  const merged = [{ ...sorted[0] }];
  for (let i = 1; i < sorted.length; i++) {
    const last = merged[merged.length - 1];
    if (sorted[i].start <= last.end) {
      last.end = Math.max(last.end, sorted[i].end);
    } else {
      merged.push({ ...sorted[i] });
    }
  }
  return merged;
}

function calcWatchedSeconds(mergedSegments) {
  return mergedSegments.reduce((acc, seg) => acc + (seg.end - seg.start), 0);
}

async function logEvent(lectureId, eventType, eventData) {
  const token = localStorage.getItem('access_token');
  if (!token) return;
  try {
    await fetch(`${API_URL}/learning_events`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        lecture_id: parseInt(lectureId),
        event_type: eventType,
        event_data: eventData,
      }),
    });
  } catch (e) { }
}

async function fetchLectureQuestions(lectureId, signal, token) {
  const questionRes = await fetch(`${API_URL}/lectures/${lectureId}/questions`, {
    signal,
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!questionRes.ok) {
    throw new Error('無法載入題目資料');
  }

  const questionData = await questionRes.json();
  if (!Array.isArray(questionData)) return [];

  return questionData.sort((a, b) => (
    (questionPlaybackTime(a) ?? Infinity) - (questionPlaybackTime(b) ?? Infinity)
  ));
}

async function optionalRequest(request, fallback = null, onError) {
  try {
    return await request;
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    console.error('Optional lecture request failed:', error);
    onError?.(error);
    return fallback;
  }
}

async function responseErrorMessage(response, label) {
  let detail = '';
  try {
    const body = await response.clone().json();
    detail = body?.detail || body?.message || '';
  } catch {
    try {
      detail = (await response.clone().text()).trim();
    } catch {
      detail = '';
    }
  }
  const suffix = detail ? `：${detail}` : '';
  return `${label}（HTTP ${response.status}）${suffix}`;
}

async function saveProgress(lectureId, lastPosition, watchedSeconds, totalDuration) {
  const token = localStorage.getItem('access_token');
  if (!token) return;
  const completed = totalDuration > 0 && watchedSeconds / totalDuration >= COMPLETION_THRESHOLD;
  try {
    await fetch(`${API_URL}/video_progresses`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        lecture_id: parseInt(lectureId),
        last_position: Math.floor(lastPosition),
        watched_seconds: Math.floor(watchedSeconds),
        completed,
      }),
    });
    const cached = lectureDetailCache.get(`${lectureId}:${token}`);
    if (cached) {
      cached.data.watchedSeconds = Math.floor(watchedSeconds);
      cached.data.isCompleted = completed;
      cached.data.watchedPercent = totalDuration
        ? Math.min(Math.round((watchedSeconds / totalDuration) * 100), 100)
        : cached.data.watchedPercent;
    }
  } catch (e) { }
}

// =====================================================================
// 主元件
// =====================================================================

function LectureDetail() {
  const { id, lectureId } = useParams();
  const { hash, search } = useLocation();
  const searchParams = new URLSearchParams(search);
  const requestedTime = searchParams.get('t');
  const reviewPoint = searchParams.get('reviewPoint');
  const requestedStart = requestedTime !== null && requestedTime.trim() !== ''
    && Number.isFinite(Number(requestedTime)) && Number(requestedTime) >= 0
    ? Number(requestedTime) : null;
  const token = localStorage.getItem('access_token');
  const cacheKey = `${lectureId}:${token || 'anonymous'}`;
  const invalidateLectureDetailCache = () => lectureDetailCache.delete(cacheKey);
  const [summary, setSummary] = useState('');
  const [knowledgePoints, setKnowledgePoints] = useState([]);
  const [videoId, setVideoId] = useState('');
  const [videoError, setVideoError] = useState('');
  const [playerMode, setPlayerMode] = useState('youtube');
  const [backupInfo, setBackupInfo] = useState(null);
  const [mediaInfo, setMediaInfo] = useState(null);
  const [mindmapMarkdown, setMindmapMarkdown] = useState('');
  const [notes, setNotes] = useState([]);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [showNoteInput, setShowNoteInput] = useState(false);
  const [editingNoteId, setEditingNoteId] = useState(null);
  const [editContent, setEditContent] = useState('');
  const [editTitle, setEditTitle] = useState('');
  const [wasPlayingBeforeNote, setWasPlayingBeforeNote] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [activeTab, setActiveTab] = useState('summary');
  const [activeKp, setActiveKp] = useState(null);
  const knowledgeListRef = useRef(null);
  const activeKnowledgePointRef = useRef(null);
  const [userProfile, setUserProfile] = useState(null);
  const [summaryError, setSummaryError] = useState('');
  const [questions, setQuestions] = useState([]);
  const [activeQuestion, setActiveQuestion] = useState(null);
  const [questionOrigin, setQuestionOrigin] = useState('timed');
  const [welcomeReminder, setWelcomeReminder] = useState(false);
  const [leavePrompt, setLeavePrompt] = useState(null);

  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [id, lectureId]);
  const [selectedAnswer, setSelectedAnswer] = useState('');
  const [questionFeedback, setQuestionFeedback] = useState(null);
  const [questionSubmitting, setQuestionSubmitting] = useState(false);
  const [resettingQuestions, setResettingQuestions] = useState(false);
  const [resetMessage, setResetMessage] = useState('');
  const [watchedPercent, setWatchedPercent] = useState(0);
  const [isCompleted, setIsCompleted] = useState(false);
  const [videoEndKey, setVideoEndKey] = useState(null);
  const hasVideoEnded = videoEndKey === cacheKey;
  const { pending: pendingQuestions } = useMemo(
    () => partitionPracticeQuestions(questions, isCompleted, hasVideoEnded),
    [questions, isCompleted, hasVideoEnded]
  );
  const endQuestionCount = hasVideoEnded
    ? pendingQuestions.filter(question => questionPlaybackTime(question) === null).length
    : 0;
  const skippedQuestionCount = questions.filter(question => question.learning_status === 'skipped').length;

  const mindmapSvgRef = useRef(null);
  const playerRef = useRef(null);
  const youtubeContainerRef = useRef(null);
  const htmlVideoRef = useRef(null);
  const switchPositionRef = useRef(null);
  const playerReadyRef = useRef(false);
  const pauseCountRef = useRef(0);
  const suppressNextPauseEventRef = useRef(false);
  const segmentStartRef = useRef(0);
  const totalDurationRef = useRef(0);
  const watchedSegmentsRef = useRef([]);
  const prevWatchedSecondsRef = useRef(0); // 資料庫累積舊值
  const lastObservedTimeRef = useRef(null);
  const lastObservedAtRef = useRef(null);
  const lastPlayerStateRef = useRef(null);
  const ignoreSeekUntilRef = useRef(0);
  const trackingIntervalRef = useRef(null);
  const saveIntervalRef = useRef(null);
  const playerLoadTimeoutRef = useRef(null);
  const pauseHelpTimerRef = useRef(null);
  const questionsRef = useRef([]);
  const timedQuestionsEnabledRef = useRef(true);
  const activeQuestionRef = useRef(null);
  const shownQuestionIdsRef = useRef(new Set());
  const completedQuestionIdsRef = useRef(new Set());
  const lastQuestionCheckTimeRef = useRef(null);
  const practiceSectionRef = useRef(null);
  const allowLeaveRef = useRef(false);

  useEffect(() => {
    if (!loading && hash === '#classroom-practice-title') {
      practiceSectionRef.current?.scrollIntoView?.({ block: 'start' });
    }
  }, [hash, lectureId, loading]);

  const [chatMessages, setChatMessages] = useState([]);
  const [chatInitialized, setChatInitialized] = useState(false);
  const [chatInput, setChatInput] = useState('');
  const [chatImage, setChatImage] = useState(null);
  const [chatImagePreview, setChatImagePreview] = useState('');
  const [chatImageError, setChatImageError] = useState('');
  const [chatLoading, setChatLoading] = useState(false);
  const [pauseHelpPrompt, setPauseHelpPrompt] = useState(null);
  const chatFeedRef = useRef(null);
  const chatImageInputRef = useRef(null);

  useEffect(() => {
    setChatImage(null);
    setChatImageError('');
  }, [lectureId]);

  useEffect(() => {
    if (!chatImage) {
      setChatImagePreview('');
      return;
    }
    const url = URL.createObjectURL(chatImage);
    setChatImagePreview(url);
    return () => URL.revokeObjectURL(url);
  }, [chatImage]);

  const getPlayerCurrentTime = useCallback((fallback = 0) => {
    const player = playerRef.current;
    if (!player || typeof player.getCurrentTime !== 'function') return fallback;

    try {
      return player.getCurrentTime() || 0;
    } catch {
      // The YouTube player can be destroyed while React is cleaning up an effect.
      return fallback;
    }
  }, []);

  useEffect(() => {
    setActiveKp(null);
    if (loading || !knowledgePoints.length) return undefined;
    const syncKnowledgePoint = () => {
      const index = playerReadyRef.current
        ? findActiveKnowledgePoint(knowledgePoints, getPlayerCurrentTime()) : null;
      setActiveKp(current => current === index ? current : index);
    };
    syncKnowledgePoint();
    // Read the existing player locally; this does not make network requests.
    const timer = window.setInterval(syncKnowledgePoint, 500);
    return () => window.clearInterval(timer);
  }, [getPlayerCurrentTime, knowledgePoints, lectureId, loading, playerMode]);

  useEffect(() => {
    if (activeKp === null) return;
    const list = knowledgeListRef.current;
    const point = activeKnowledgePointRef.current;
    if (!list || !point) return;
    const pointBounds = point.getBoundingClientRect();
    const listBounds = list.getBoundingClientRect();
    const target = list.scrollTop + pointBounds.top - listBounds.top - list.clientTop
      + pointBounds.height / 2 - list.clientHeight / 2;
    const top = Math.max(0, Math.min(target, list.scrollHeight - list.clientHeight));
    const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (typeof list.scrollTo === 'function') {
      list.scrollTo({ top, behavior: reducedMotion ? 'auto' : 'smooth' });
    } else {
      list.scrollTop = top;
    }
  }, [activeKp]);


  const cancelPauseHelp = useCallback((dismissPrompt = true) => {
    if (pauseHelpTimerRef.current) {
      window.clearTimeout(pauseHelpTimerRef.current);
      pauseHelpTimerRef.current = null;
    }
    if (dismissPrompt) setPauseHelpPrompt(null);
  }, []);

  const schedulePauseHelp = useCallback((pausedAt) => {
    cancelPauseHelp(false);
    const timestamp = Math.max(0, Math.floor(pausedAt));
    pauseHelpTimerRef.current = window.setTimeout(() => {
      pauseHelpTimerRef.current = null;
      const playerState = playerRef.current?.getPlayerState?.();
      if (playerState !== PLAYER_STATE.PAUSED || activeQuestionRef.current || document.hidden) return;
      setPauseHelpPrompt({ timestamp });
      logEvent(lectureId, 'pause_help_prompt', { timestamp, paused_seconds: 30 });
    }, PAUSE_HELP_DELAY_MS);
  }, [cancelPauseHelp, lectureId]);

  useEffect(() => {
    cancelPauseHelp();
    return () => cancelPauseHelp();
  }, [cancelPauseHelp, lectureId]);

  // 更新進度顯示
  function updateProgressDisplay(totalWatched, totalDuration) {
    if (!totalDuration) return;
    const percent = Math.min(Math.round((totalWatched / totalDuration) * 100), 100);
    setWatchedPercent(percent);
    setIsCompleted(totalWatched / totalDuration >= COMPLETION_THRESHOLD);
  }

  const markVideoEnded = useCallback(() => {
    setVideoEndKey(cacheKey);
    const cached = lectureDetailCache.get(cacheKey);
    if (cached) cached.data.videoEnded = true;
  }, [cacheKey]);

  const showTimedQuestion = useCallback((question, currentTime) => {
    if (!timedQuestionsEnabledRef.current || !question || activeQuestionRef.current || completedQuestionIdsRef.current.has(question.id)) return;

    shownQuestionIdsRef.current.add(question.id);
    activeQuestionRef.current = question;
    setActiveQuestion(question);
    setQuestionOrigin('timed');
    setSelectedAnswer('');
    setQuestionFeedback(null);
    // This pause is caused by the timed-question system, not by the student.
    cancelPauseHelp();
    suppressNextPauseEventRef.current = true;
    playerRef.current?.pauseVideo?.();
    logEvent(lectureId, 'question_popup', {
      question_id: question.id,
      timestamp: Math.floor(currentTime),
    });
  }, [cancelPauseHelp, lectureId]);

  const maybeShowTimedQuestion = useCallback((currentTime) => {
    if (!timedQuestionsEnabledRef.current || activeQuestionRef.current) return;

    const previousTime = lastQuestionCheckTimeRef.current;
    lastQuestionCheckTimeRef.current = currentTime;
    const nextQuestion = findTimedQuestion({
      questions: questionsRef.current,
      currentTime,
      previousTime,
      shownIds: shownQuestionIdsRef.current,
      completedIds: completedQuestionIdsRef.current,
    });

    if (!nextQuestion) return;
    showTimedQuestion(nextQuestion, currentTime);
  }, [showTimedQuestion]);

  // 編輯筆記時影片是否正在撥放
  function pauseVideoForNote() {
    const player = playerRef.current;

    if (!player) return;

    const state = player.getPlayerState();

    setWasPlayingBeforeNote(state === PLAYER_STATE.PLAYING);

    if (state === PLAYER_STATE.PLAYING) {
      cancelPauseHelp();
      suppressNextPauseEventRef.current = true;
      player.pauseVideo();
    }
  }

  function resumeVideoAfterNote() {
    if (wasPlayingBeforeNote && playerRef.current) {
      playerRef.current.playVideo();
    }

    setWasPlayingBeforeNote(false);
  }

  useEffect(() => {
    if (playerMode !== 'youtube' || !videoError || backupInfo?.status !== 'completed' || !backupInfo.playback_url) return;

    cancelPauseHelp();
    const currentTime = playerReadyRef.current
      ? getPlayerCurrentTime() || lastObservedTimeRef.current || null
      : null;
    switchPositionRef.current = currentTime;
    logEvent(lectureId, 'player_switched', {
      from: 'youtube',
      to: 'backup',
      timestamp: currentTime === null ? null : Math.floor(currentTime),
      triggered_by: 'youtube_error',
    });
    setVideoError('');
    setPlayerMode('backup');
  }, [backupInfo, cancelPauseHelp, getPlayerCurrentTime, lectureId, playerMode, videoError]);

  // 新增筆記
  async function createNote() {
    if (!token) {
      alert('請先登入');
      return;
    }

    if (!noteContent.trim()) {
      alert('請輸入筆記內容');
      return;
    }

    try {
      const res = await fetch(
        `${API_URL}/lectures/${lectureId}/notes`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            title: noteTitle.trim() || null,
            content: noteContent.trim(),
            video_timestamp: Math.floor(getPlayerCurrentTime()),
          }),
        }
      );

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.detail || '新增筆記失敗');
      }

      const createdNote = await res.json();

      setNotes(prev => [createdNote, ...prev]);
      setNoteTitle('');
      setNoteContent('');
      setShowNoteInput(false);
      resumeVideoAfterNote();
    } catch (err) {
      alert(err.message || '新增筆記失敗，請稍後再試');
    }
  }

  // 修改筆記
  async function updateNote(noteId, title, content) {
    if (!token) {
      alert('請先登入');
      return;
    }

    if (!content.trim()) {
      alert('筆記內容不可為空白');
      return;
    }

    try {
      const res = await fetch(
        `${API_URL}/notes/${noteId}`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            title: title.trim() || null,
            content: content.trim(),
          }),
        }
      );

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.detail || '修改筆記失敗');
      }

      const updatedNote = await res.json();

      setNotes(prev =>
        prev.map(note => note.id === noteId ? updatedNote : note)
      );
      setEditingNoteId(null);
      resumeVideoAfterNote();
    } catch (err) {
      alert(err.message || '修改筆記失敗，請稍後再試');
    }
  }

  // 刪除筆記
  async function deleteNote(noteId) {
    if (!token) {
      alert('請先登入');
      return;
    }

    const confirmed = window.confirm('確定要刪除此筆記嗎？');

    if (!confirmed) {
      return;
    }

    try {
      const res = await fetch(
        `${API_URL}/notes/${noteId}`,
        {
          method: 'DELETE',
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.detail || '刪除筆記失敗');
      }

      setNotes(prev =>
        prev.filter(note => note.id !== noteId)
      );

    } catch (err) {
      alert(err.message || '刪除筆記失敗，請稍後再試');
    }
  }

  // 測試學生需要額外的測驗重置入口。
  useEffect(() => {
    if (!token) {
      setUserProfile(null);
      return;
    }

    fetch(`${API_URL}/name`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(res => {
        if (!res.ok) throw new Error('無法取得使用者名稱');
        return res.json();
      })
      .then(data => {
        setUserProfile(data);
      })
      .catch(() => {
        setUserProfile(null);
      });
  }, [token]);

  useEffect(() => {
    questionsRef.current = questions;
    if (!playerRef.current || !playerReadyRef.current) return;
    const currentTime = getPlayerCurrentTime();
    maybeShowTimedQuestion(currentTime);
  }, [questions, maybeShowTimedQuestion, getPlayerCurrentTime]);

  useEffect(() => {
    activeQuestionRef.current = activeQuestion;
  }, [activeQuestion]);

  useEffect(() => {
    if (!skippedQuestionCount) return undefined;
    const handleBeforeUnload = event => {
      event.preventDefault();
      event.returnValue = '';
    };
    const handleLinkClick = event => {
      if (allowLeaveRef.current || event.defaultPrevented || event.button !== 0) return;
      const anchor = event.target.closest?.('a[href]');
      if (!anchor || anchor.target === '_blank' || anchor.hasAttribute('download')) return;
      const target = new URL(anchor.href, window.location.href);
      if (target.origin !== window.location.origin || target.href === window.location.href) return;
      event.preventDefault();
      event.stopPropagation();
      setLeavePrompt({ href: target.href });
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    document.addEventListener('click', handleLinkClick, true);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      document.removeEventListener('click', handleLinkClick, true);
    };
  }, [skippedQuestionCount]);

  // 載入課程資料（同時撈觀看進度，確保 prevWatchedSecondsRef 在播放前就設好）
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const cached = lectureDetailCache.get(cacheKey);
    const applyCachedData = data => {
      timedQuestionsEnabledRef.current = data.timedQuestionsEnabled !== false;
      setSummary(data.summary);
      setKnowledgePoints(data.knowledgePoints);
      setVideoId(data.videoId);
      setVideoError(data.videoError);
      setPlayerMode(data.playerMode);
      setBackupInfo(data.backupInfo);
      setMediaInfo(data.mediaInfo);
      setMindmapMarkdown(data.mindmapMarkdown);
      setQuestions(data.questions);
      setChatMessages(data.chatMessages);
      setChatInitialized(true);
      prevWatchedSecondsRef.current = data.watchedSeconds;
      setIsCompleted(data.isCompleted);
      if (data.videoEnded) markVideoEnded();
      setWatchedPercent(data.watchedPercent);
      shownQuestionIdsRef.current = new Set(data.shownQuestionIds);
      completedQuestionIdsRef.current = new Set(data.completedQuestionIds);
      setWelcomeReminder(data.welcomeReminder);
      lastQuestionCheckTimeRef.current = null;
    };

    async function fetchData() {
      if (!cached) setLoading(true);
      setError(null);
      if (!cached) setSummaryError('');
      let summaryRequestFailed = false;
      const data = cached ? { ...cached.data } : {
        summary: '',
        knowledgePoints: [],
        videoId: '',
        videoError: '',
        playerMode: 'youtube',
        backupInfo: null,
        mediaInfo: null,
        mindmapMarkdown: '',
        questions: [],
        chatMessages: [],
        watchedSeconds: 0,
        isCompleted: false,
        watchedPercent: 0,
        shownQuestionIds: [],
        completedQuestionIds: [],
        welcomeReminder: false,
      };
      try {
        const authOptions = token
          ? { headers: { Authorization: `Bearer ${token}` }, signal }
          : null;
        const [
          lectureRes,
          kpRes,
          summaryRes,
          mmRes,
          pendingQuestions,
          progressRes,
          attemptsRes,
          chatRes,
        ] = await Promise.all([
          fetch(`${API_URL}/lectures/${lectureId}`, { signal }),
          optionalRequest(fetch(`${API_URL}/lectures/${lectureId}/knowledge_points`, { signal })),
          optionalRequest(
            fetch(`${API_URL}/lectures/${lectureId}/summaries`, { signal }),
            null,
            error => {
              summaryRequestFailed = true;
              if (!signal.aborted) {
                setSummaryError(`連線失敗：${error.message || '無法連線到伺服器'}`);
              }
            }
          ),
          optionalRequest(fetch(`${API_URL}/lectures/${lectureId}/mindmaps`, { signal })),
          optionalRequest(fetchLectureQuestions(lectureId, signal, token), []),
          authOptions
            ? optionalRequest(fetch(`${API_URL}/video_progresses/${lectureId}`, authOptions))
            : Promise.resolve(null),
          authOptions
            ? optionalRequest(fetch(`${API_URL}/lectures/${lectureId}/question-attempts`, authOptions))
            : Promise.resolve(null),
          authOptions
            ? optionalRequest(fetch(`${API_URL}/lectures/${lectureId}/chats`, authOptions))
            : Promise.resolve(null),
        ]);

        if (signal.aborted) return;
        if (!lectureRes.ok) {
          throw new Error(`無法載入小節資料 (HTTP ${lectureRes.status})`);
        }
        if (lectureRes.ok) {
          const lectureData = await lectureRes.json();
          const lecture = lectureData[0] || {};
          data.durationSeconds = lecture.duration_seconds;
          data.timedQuestionsEnabled = lecture.timed_questions_enabled !== false;
          timedQuestionsEnabledRef.current = data.timedQuestionsEnabled;
          if (lecturePlayerMode(lecture) === 'local') {
            data.videoId = '';
            data.backupInfo = null;
            data.mediaInfo = null;
            data.playerMode = 'local';
            data.videoError = '';
            setVideoId('');
            setBackupInfo(null);
            const mediaRes = await fetch(`${API_URL}/lectures/${lectureId}/media`, {
              headers: { Authorization: `Bearer ${token}` },
              signal,
            });
            if (!mediaRes.ok) throw new Error('無法取得本機影片播放網址');
            data.mediaInfo = await mediaRes.json();
            setMediaInfo(data.mediaInfo);
            setPlayerMode('local');
            setVideoError('');
          } else {
            const raw = lecture.media_url;
            const vid = extractYouTubeVideoId(raw);
            data.videoId = vid || '';
            data.mediaInfo = null;
            data.playerMode = 'youtube';
            data.videoError = vid ? '' : '影片連結格式無法解析';
            data.backupInfo = { status: lecture.backup_status || 'not_requested' };
            setMediaInfo(null);
            setVideoId(data.videoId);
            setVideoError(data.videoError);
            setPlayerMode('youtube');
            setBackupInfo({ status: lecture.backup_status || 'not_requested' });
          }
          if (lecture.media_source !== 'upload' && token && lecture.backup_status === 'completed') {
            const backupRes = await fetch(`${API_URL}/lectures/${lectureId}/backup`, {
              headers: { Authorization: `Bearer ${token}` },
              signal,
            });
            if (backupRes.ok) {
              data.backupInfo = await backupRes.json();
              setBackupInfo(data.backupInfo);
            }
          }
        }

        if (kpRes?.ok) {
          const kpData = await kpRes.json();
          if (Array.isArray(kpData)) {
            data.knowledgePoints = kpData;
            setKnowledgePoints(kpData);
          }
        }

        if (summaryRes && !summaryRes.ok) {
          summaryRequestFailed = true;
          setSummaryError(await responseErrorMessage(summaryRes, '摘要請求失敗'));
        } else if (summaryRes?.ok) {
          const summaryData = await summaryRes.json();
          if (summaryData?.summary_text) {
            try {
              const parsed = JSON.parse(summaryData.summary_text);
              data.summary = parsed.summary ?? summaryData.summary_text;
            } catch {
              data.summary = summaryData.summary_text;
            }
            setSummary(data.summary);
          }
          setSummaryError('');
        }

        if (mmRes?.ok) {
          const mmData = await mmRes.json();
          const mindmapJson = mmData?.[0]?.mindmap_json;
          if (mindmapJson?.markdown) {
            data.mindmapMarkdown = mindmapJson.markdown;
          } else if (mindmapJson?.mind_map) {
            data.mindmapMarkdown = convertLegacyMindmapToMarkdown(mindmapJson.mind_map);
          }
          setMindmapMarkdown(data.mindmapMarkdown);
        }

        // 提早撈觀看進度，確保在 onReady 前就設好 prevWatchedSecondsRef
        if (progressRes?.ok) {
          const progressData = await progressRes.json();
          data.watchedSeconds = progressData?.watched_seconds || 0;
          data.isCompleted = !!progressData?.completed;
          if (savedPositionReachedEnd(progressData?.last_position, data.durationSeconds)) {
            data.videoEnded = true;
            markVideoEnded();
          }
          data.watchedPercent = data.isCompleted ? 100 : 0;
          if (progressData?.watched_seconds > 0) {
            prevWatchedSecondsRef.current = progressData.watched_seconds;
          }
          setIsCompleted(data.isCompleted);
          setWatchedPercent(data.watchedPercent);
        }

        if (attemptsRes?.ok) {
          const attempts = await attemptsRes.json();
          data.shownQuestionIds = (attempts || []).map(attempt => attempt.question_id);
        }
        shownQuestionIdsRef.current = new Set(data.shownQuestionIds);

        if (chatRes?.ok) {
          const chatData = await chatRes.json();

          const messages = [];

          chatData.messages.forEach(chat => {
            messages.push({
              role: "user",
              text: chat.question,
            });

            messages.push({
              role: "assistant",
              text: chat.answer,
            });
          });

          data.chatMessages = messages;
          setChatMessages(messages);
        }
        if (!chatRes?.ok && !cached) setChatMessages([]);

        setChatInitialized(true);

        completedQuestionIdsRef.current = new Set(
          pendingQuestions
            .filter(question => question.learning_status === 'completed')
            .map(question => question.id)
        );
        data.questions = pendingQuestions;
        data.completedQuestionIds = [...completedQuestionIdsRef.current];
        data.welcomeReminder = pendingQuestions.some(
          question => question.learning_status === 'skipped'
        );
        shownQuestionIdsRef.current = new Set([
          ...shownQuestionIdsRef.current,
          ...completedQuestionIdsRef.current,
        ]);
        data.shownQuestionIds = [...shownQuestionIdsRef.current];
        setQuestions(pendingQuestions);
        setWelcomeReminder(data.welcomeReminder);
        lastQuestionCheckTimeRef.current = null;
        if (!signal.aborted && !summaryRequestFailed) {
          lectureDetailCache.set(cacheKey, { data, fetchedAt: Date.now() });
        }
      } catch (err) {
        if (err.name !== 'AbortError' && !signal.aborted) {
          setError(err.message || '取得資料失敗');
        }
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    }
    if (cached) {
      applyCachedData(cached.data);
      setLoading(false);
      setError(null);
      if (Date.now() - cached.fetchedAt < LECTURE_DETAIL_CACHE_TTL_MS) {
        return () => controller.abort();
      }
    } else {
      setSummary('');
      setSummaryError('');
      setKnowledgePoints([]);
      setVideoId('');
      setVideoError('');
      setPlayerMode('youtube');
      setBackupInfo(null);
      setMediaInfo(null);
      setMindmapMarkdown('');
      setQuestions([]);
      setChatMessages([]);
      setChatInitialized(false);
      prevWatchedSecondsRef.current = 0;
      setIsCompleted(false);
      setWatchedPercent(0);
      shownQuestionIdsRef.current = new Set();
      completedQuestionIdsRef.current = new Set();
      setWelcomeReminder(false);
    }

    fetchData();
    return () => controller.abort();
  }, [cacheKey, lectureId, markVideoEnded, token]);

  // 將後端產生的 Markdown 轉換成可縮放、拖曳的 Markmap。
  useEffect(() => {
    const svg = mindmapSvgRef.current;
    if (loading || activeTab !== 'mindmap' || !mindmapMarkdown || !svg) return;

    const transformer = new Transformer();
    const { root } = transformer.transform(mindmapMarkdown);
    const markmap = Markmap.create(svg, {
      autoFit: true,
      duration: 300,
      initialExpandLevel: 3,
      maxWidth: 260,
      paddingX: 16,
    });

    // D3's default extent reads SVG percentage lengths, which can throw after unmount.
    markmap.zoom.extent(() => {
      const { width, height } = svg.getBoundingClientRect();
      return [[0, 0], [Math.max(1, width), Math.max(1, height)]];
    });
    markmap.setData(root);

    return () => {
      // A resize callback already queued by Markmap can still run after destroy.
      markmap.state.data = undefined;
      markmap.svg.interrupt().selectAll('*').interrupt();
      markmap.destroy();
    };
  }, [activeTab, loading, mindmapMarkdown]);

  useEffect(() => {
    if (!token || !lectureId) return;

    const fetchNotes = async () => {
      try {
        const res = await fetch(
          `${API_URL}/lectures/${lectureId}/notes`,
          {
            headers: {
              Authorization: `Bearer ${token}`
            }
          }
        );

        if (!res.ok) {
          const errorData = await res.json().catch(() => ({}));
          console.error('取得筆記失敗：', res.status, errorData);
          throw new Error(errorData.detail || '取得筆記失敗');
        }

        const data = await res.json();
        setNotes(data);

      } catch (error) {
        console.error(error);
      }
    };

    fetchNotes();

  }, [lectureId, token]);

  // 初始化 YouTube IFrame API
  useEffect(() => {
    if (!videoId || playerMode !== 'youtube') return;
    const youtubeContainer = youtubeContainerRef.current;
    if (!youtubeContainer) return;
    const watchedSegments = watchedSegmentsRef.current;
    let disposed = false;
    let playbackFailed = false;
    setVideoError('');
    playerReadyRef.current = false;

    function observePlaybackPosition(currentTime, currentState) {
      const now = Date.now();
      const previousTime = lastObservedTimeRef.current;
      const previousAt = lastObservedAtRef.current;
      const previousState = lastPlayerStateRef.current;

      if (
        previousTime !== null &&
        previousAt !== null &&
        now >= ignoreSeekUntilRef.current
      ) {
        const elapsedSeconds = (now - previousAt) / 1000;
        const expectedAdvance =
          previousState === PLAYER_STATE.PLAYING ? elapsedSeconds : 0;
        const expectedTime = previousTime + expectedAdvance;

        // A sizeable discontinuity from the expected playback position means
        // the student used YouTube's own timeline controls.
        if (Math.abs(currentTime - expectedTime) >= 3) {
          logEvent(lectureId, 'seek', {
            from: Math.floor(expectedTime),
            to: Math.floor(currentTime),
            triggered_by: 'player_controls',
              player_type: 'youtube',
          });
        }
      }

      lastObservedTimeRef.current = currentTime;
      lastObservedAtRef.current = now;
      lastPlayerStateRef.current = currentState;
    }

    function getTotalWatched() {
      const merged = mergeSegments(watchedSegmentsRef.current);
      return prevWatchedSecondsRef.current + calcWatchedSeconds(merged);
    }

    function initPlayer() {
      if (disposed || !window.YT || !window.YT.Player) return;
      if (playerRef.current) {
        playerRef.current.destroy();
        playerRef.current = null;
      }

      // YouTube replaces its target node with an iframe. Keep that mutation
      // inside a wrapper owned by React so source switching cannot make React
      // remove a node that YouTube has already replaced.
      const mountNode = document.createElement('div');
      youtubeContainer.replaceChildren(mountNode);

      playerRef.current = new window.YT.Player(mountNode, {
        width: '100%',
        height: '100%',
        videoId: videoId,
        playerVars: {
          rel: 0,
          modestbranding: 1,
          playsinline: 1,
          origin: window.location.origin,
          widget_referrer: window.location.href,
        },
        events: {
          onReady: async (event) => {
            if (disposed || playbackFailed) return;
            playerReadyRef.current = true;
            setVideoError('');
            if (playerLoadTimeoutRef.current) {
              clearTimeout(playerLoadTimeoutRef.current);
              playerLoadTimeoutRef.current = null;
            }
            totalDurationRef.current = event.target.getDuration();

            const switchedPosition = switchPositionRef.current ?? requestedStart;
            if (Number.isFinite(switchedPosition)) {
              const bounded = Math.min(switchedPosition, totalDurationRef.current || switchedPosition);
              ignoreSeekUntilRef.current = Date.now() + 3000;
              event.target.seekTo(bounded, true);
              lastObservedTimeRef.current = bounded;
              lastObservedAtRef.current = Date.now();
              switchPositionRef.current = null;
            // onReady 只負責續播，prevWatchedSecondsRef 已在 fetchData 設好
            } else if (token) {
              try {
                const res = await fetch(`${API_URL}/video_progresses/${lectureId}`, {
                  headers: { Authorization: `Bearer ${token}` },
                });
                if (res.ok) {
                  const data = await res.json();
                  if (!disposed && !playbackFailed && data?.last_position > 0) {
                    if (savedPositionReachedEnd(data.last_position, totalDurationRef.current)) markVideoEnded();
                    ignoreSeekUntilRef.current = Date.now() + 3000;
                    event.target.seekTo(data.last_position, true);
                    lastObservedTimeRef.current = data.last_position;
                    lastObservedAtRef.current = Date.now();
                  }
                }
              } catch (e) { }
            }

            if (disposed || playbackFailed) return;
            // 初始顯示進度
            updateProgressDisplay(prevWatchedSecondsRef.current, totalDurationRef.current);

            // 每 2 秒記錄播放片段
            trackingIntervalRef.current = setInterval(() => {
              if (!playerRef.current || !playerReadyRef.current) return;
              const state = playerRef.current.getPlayerState?.();
              if (state === PLAYER_STATE.PLAYING) {
                const currentTime = getPlayerCurrentTime();
                observePlaybackPosition(currentTime, state);
                watchedSegmentsRef.current.push({
                  start: Math.max(0, currentTime - 2),
                  end: currentTime,
                });
                // 每 2 秒更新進度顯示
                updateProgressDisplay(getTotalWatched(), totalDurationRef.current);
                maybeShowTimedQuestion(currentTime);
              }
            }, 2000);

            // 每 30 秒自動存一次
            saveIntervalRef.current = setInterval(() => {
              const lastPosition = getPlayerCurrentTime();
              const totalWatched = getTotalWatched();
              saveProgress(lectureId, lastPosition, totalWatched, totalDurationRef.current);
              updateProgressDisplay(totalWatched, totalDurationRef.current);
            }, 30000);
          },

          onStateChange: (event) => {
            if (disposed || playbackFailed) return;
            const state = event.data;
            const currentTime = getPlayerCurrentTime();
            observePlaybackPosition(currentTime, state);

            if (state === PLAYER_STATE.PLAYING) {
              cancelPauseHelp();
              segmentStartRef.current = currentTime;
              logEvent(lectureId, 'play', {
                timestamp: Math.floor(currentTime),
                player_type: 'youtube',
              });
              maybeShowTimedQuestion(currentTime);
            }

            if (state === PLAYER_STATE.PAUSED) {
              if (segmentStartRef.current < currentTime) {
                watchedSegmentsRef.current.push({
                  start: segmentStartRef.current,
                  end: currentTime,
                });
              }
              if (suppressNextPauseEventRef.current) {
                suppressNextPauseEventRef.current = false;
                cancelPauseHelp();
              } else {
                pauseCountRef.current += 1;
                logEvent(lectureId, 'pause', {
                  timestamp: Math.floor(currentTime),
                  pause_count: pauseCountRef.current,
                  player_type: 'youtube',
                });
                schedulePauseHelp(currentTime);
              }
              const totalWatched = getTotalWatched();
              saveProgress(lectureId, currentTime, totalWatched, totalDurationRef.current);
              updateProgressDisplay(totalWatched, totalDurationRef.current);
            }

            if (state === PLAYER_STATE.ENDED) {
              markVideoEnded();
              cancelPauseHelp();
              if (segmentStartRef.current < currentTime) {
                watchedSegmentsRef.current.push({
                  start: segmentStartRef.current,
                  end: currentTime,
                });
              }
              const totalWatched = getTotalWatched();
              saveProgress(lectureId, currentTime, totalWatched, totalDurationRef.current);
              updateProgressDisplay(totalWatched, totalDurationRef.current);
              logEvent(lectureId, 'watch_progress', {
                last_position: Math.floor(currentTime),
                watched_seconds: Math.floor(totalWatched),
                total_duration: Math.floor(totalDurationRef.current),
                completed: totalWatched / totalDurationRef.current >= COMPLETION_THRESHOLD,
                player_type: 'youtube',
              });
            }
          },

          onError: (event) => {
            if (disposed) return;
            playbackFailed = true;
            clearTimeout(playerLoadTimeoutRef.current);
            playerLoadTimeoutRef.current = null;
            setVideoError(`YouTube 播放器載入失敗（錯誤 ${event.data}）`);
          },
        },
      });
    }

    playerLoadTimeoutRef.current = setTimeout(() => {
      if (!playerReadyRef.current) {
        setVideoError('YouTube 播放器沒有成功載入，可能是瀏覽器未送出 referrer 或影片禁止嵌入播放');
      }
    }, 8000);

    if (window.YT && window.YT.Player) {
      initPlayer();
    } else {
      window.onYouTubeIframeAPIReady = initPlayer;
      if (!document.getElementById('yt-api-script')) {
        const tag = document.createElement('script');
        tag.id = 'yt-api-script';
        tag.src = 'https://www.youtube.com/iframe_api';
        document.head.appendChild(tag);
      }
    }

    return () => {
      disposed = true;
      const segments = watchedSegments;
      const prevWatched = prevWatchedSecondsRef.current;
      if (playerRef.current && playerReadyRef.current) {
        const currentTime = playbackFailed ? switchPositionRef.current : getPlayerCurrentTime();
        if (currentTime !== null) {
          if (segmentStartRef.current < currentTime) {
            segments.push({ start: segmentStartRef.current, end: currentTime });
          }
          const merged = mergeSegments(segments);
          const totalWatched = prevWatched + calcWatchedSeconds(merged);
          saveProgress(lectureId, currentTime, totalWatched, totalDurationRef.current);
        }
      }
      if (trackingIntervalRef.current) clearInterval(trackingIntervalRef.current);
      if (saveIntervalRef.current) clearInterval(saveIntervalRef.current);
      if (playerLoadTimeoutRef.current) {
        clearTimeout(playerLoadTimeoutRef.current);
        playerLoadTimeoutRef.current = null;
      }
      cancelPauseHelp();
      playerReadyRef.current = false;
      playerRef.current?.destroy?.();
      playerRef.current = null;
      youtubeContainer.replaceChildren();
    };
  }, [videoId, lectureId, token, playerMode, maybeShowTimedQuestion, getPlayerCurrentTime, cancelPauseHelp, markVideoEnded, requestedStart, schedulePauseHelp]);

  // HTML5 adapter：供備份影片與本機上傳影片共用。
  useEffect(() => {
    const playbackUrl = playerMode === 'local'
      ? mediaInfo?.playback_url
      : backupInfo?.playback_url;
    if (!['backup', 'local'].includes(playerMode) || !playbackUrl) return;
    const video = htmlVideoRef.current;
    if (!video) return;
    const watchedSegments = watchedSegmentsRef.current;

    const adapter = {
      playVideo: () => video.play(),
      pauseVideo: () => video.pause(),
      seekTo: seconds => { video.currentTime = Math.max(0, Math.min(Number(seconds) || 0, video.duration || Number(seconds) || 0)); },
      getCurrentTime: () => video.currentTime || 0,
      getDuration: () => video.duration || 0,
      getPlayerState: () => video.ended ? PLAYER_STATE.ENDED : video.paused ? PLAYER_STATE.PAUSED : PLAYER_STATE.PLAYING,
      destroy: () => {},
    };
    playerRef.current = adapter;
    playerReadyRef.current = false;

    const getTotalWatched = () => (
      prevWatchedSecondsRef.current + calcWatchedSeconds(mergeSegments(watchedSegmentsRef.current))
    );

    const startIntervals = () => {
      if (trackingIntervalRef.current) clearInterval(trackingIntervalRef.current);
      if (saveIntervalRef.current) clearInterval(saveIntervalRef.current);
      trackingIntervalRef.current = setInterval(() => {
        if (video.paused || video.ended) return;
        const currentTime = video.currentTime || 0;
        watchedSegmentsRef.current.push({ start: Math.max(0, currentTime - 2), end: currentTime });
        updateProgressDisplay(getTotalWatched(), totalDurationRef.current);
        maybeShowTimedQuestion(currentTime);
      }, 2000);
      saveIntervalRef.current = setInterval(() => {
        const totalWatched = getTotalWatched();
        saveProgress(lectureId, video.currentTime || 0, totalWatched, totalDurationRef.current);
      }, 30000);
    };

    const onLoadedMetadata = async () => {
      playerReadyRef.current = true;
      totalDurationRef.current = video.duration || totalDurationRef.current;
      let resumeAt = switchPositionRef.current ?? requestedStart;
      if (!Number.isFinite(resumeAt) && token) {
        try {
          const response = await fetch(`${API_URL}/video_progresses/${lectureId}`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (response.ok) resumeAt = (await response.json())?.last_position;
        } catch (e) { }
      }
      if (savedPositionReachedEnd(resumeAt, totalDurationRef.current)) markVideoEnded();
      if (Number.isFinite(resumeAt) && resumeAt >= 0) {
        video.currentTime = Math.min(Number(resumeAt), video.duration || Number(resumeAt));
        lastObservedTimeRef.current = video.currentTime;
        lastObservedAtRef.current = Date.now();
      }
      switchPositionRef.current = null;
      updateProgressDisplay(getTotalWatched(), totalDurationRef.current);
      startIntervals();
    };
    const onPlay = () => {
      cancelPauseHelp();
      segmentStartRef.current = video.currentTime || 0;
      lastPlayerStateRef.current = PLAYER_STATE.PLAYING;
      logEvent(lectureId, 'play', {
        timestamp: Math.floor(video.currentTime || 0),
        player_type: 'html5',
      });
      maybeShowTimedQuestion(video.currentTime || 0);
    };
    const onPause = () => {
      const currentTime = video.currentTime || 0;
      if (segmentStartRef.current < currentTime) {
        watchedSegments.push({ start: segmentStartRef.current, end: currentTime });
      }
      if (suppressNextPauseEventRef.current) {
        suppressNextPauseEventRef.current = false;
        cancelPauseHelp();
      } else if (!video.ended) {
        pauseCountRef.current += 1;
        logEvent(lectureId, 'pause', {
          timestamp: Math.floor(currentTime),
          pause_count: pauseCountRef.current,
          player_type: 'html5',
        });
        schedulePauseHelp(currentTime);
      }
      const totalWatched = getTotalWatched();
      saveProgress(lectureId, currentTime, totalWatched, totalDurationRef.current);
      updateProgressDisplay(totalWatched, totalDurationRef.current);
      lastPlayerStateRef.current = PLAYER_STATE.PAUSED;
    };
    const onSeeked = () => {
      const currentTime = video.currentTime || 0;
      const previousTime = lastObservedTimeRef.current;
      if (previousTime !== null && Math.abs(currentTime - previousTime) >= 3) {
        logEvent(lectureId, 'seek', {
          from: Math.floor(previousTime),
          to: Math.floor(currentTime),
          triggered_by: 'player_controls',
          player_type: 'html5',
        });
      }
      lastObservedTimeRef.current = currentTime;
      lastObservedAtRef.current = Date.now();
      maybeShowTimedQuestion(currentTime);
    };
    const onEnded = () => {
      markVideoEnded();
      cancelPauseHelp();
      const currentTime = video.currentTime || 0;
      const totalWatched = getTotalWatched();
      saveProgress(lectureId, currentTime, totalWatched, totalDurationRef.current);
      updateProgressDisplay(totalWatched, totalDurationRef.current);
      logEvent(lectureId, 'watch_progress', {
        last_position: Math.floor(currentTime),
        watched_seconds: Math.floor(totalWatched),
        total_duration: Math.floor(totalDurationRef.current),
        completed: totalWatched / totalDurationRef.current >= COMPLETION_THRESHOLD,
        player_type: 'html5',
      });
    };

    video.addEventListener('loadedmetadata', onLoadedMetadata);
    video.addEventListener('play', onPlay);
    video.addEventListener('pause', onPause);
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('ended', onEnded);
    if (video.readyState >= 1) onLoadedMetadata();

    return () => {
      const currentTime = video.currentTime || 0;
      if (segmentStartRef.current < currentTime && !video.paused) {
        watchedSegments.push({ start: segmentStartRef.current, end: currentTime });
      }
      const totalWatched = getTotalWatched();
      saveProgress(lectureId, currentTime, totalWatched, totalDurationRef.current);
      if (trackingIntervalRef.current) clearInterval(trackingIntervalRef.current);
      if (saveIntervalRef.current) clearInterval(saveIntervalRef.current);
      cancelPauseHelp();
      video.removeEventListener('loadedmetadata', onLoadedMetadata);
      video.removeEventListener('play', onPlay);
      video.removeEventListener('pause', onPause);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('ended', onEnded);
      if (playerRef.current === adapter) playerRef.current = null;
      playerReadyRef.current = false;
    };
  }, [playerMode, backupInfo?.playback_url, mediaInfo?.playback_url, lectureId, token, maybeShowTimedQuestion, cancelPauseHelp, markVideoEnded, requestedStart, schedulePauseHelp]);

  useEffect(() => {
    const feed = chatFeedRef.current;
    if (feed) feed.scrollTop = feed.scrollHeight;
  }, [chatMessages, chatLoading, pauseHelpPrompt]);

  function seekToTime(seconds, triggeredBy) {
    if (!playerRef.current || !playerReadyRef.current) return;

    const currentTime = getPlayerCurrentTime();

    if (segmentStartRef.current < currentTime) {
      watchedSegmentsRef.current.push({
        start: segmentStartRef.current,
        end: currentTime,
      });
    }

    logEvent(lectureId, 'seek', {
      from: Math.floor(currentTime),
      to: seconds,
      triggered_by: triggeredBy,
      player_type: ['backup', 'local'].includes(playerMode) ? 'html5' : 'youtube',
    });

    ignoreSeekUntilRef.current = Date.now() + 3000;
    lastObservedTimeRef.current = seconds;
    lastObservedAtRef.current = Date.now();
    lastPlayerStateRef.current = window.YT?.PlayerState?.PLAYING ?? 1;

    playerRef.current.seekTo(seconds, true);
    setActiveKp(findActiveKnowledgePoint(knowledgePoints, seconds));
    playerRef.current.playVideo();
    maybeShowTimedQuestion(seconds);
    segmentStartRef.current = seconds;
  }

  function seekToKnowledgePoint(startTime) {
    const seconds = timeToSeconds(startTime);
    seekToTime(seconds, 'knowledge_point');
  }

  function seekToNote(videoTimestamp) {
    seekToTime(videoTimestamp, 'note');
  }

  function selectChatImage(event) {
    const [file] = event.target.files;
    event.target.value = '';
    if (!file) return;
    if (!CHAT_IMAGE_TYPES.includes(file.type)) {
      setChatImageError('請選擇 JPG、PNG 或 WebP 圖片');
      return;
    }
    if (file.size > MAX_CHAT_IMAGE_BYTES) {
      setChatImageError('圖片大小不可超過 4 MB');
      return;
    }
    setChatImageError('');
    setChatImage(file);
  }

  // 快速提問不使用輸入區的草稿或圖片。
  async function handleAskQuestion(questionOverride) {
    const attachment = questionOverride == null ? chatImage : null;
    const question = (questionOverride ?? chatInput).trim()
      || (attachment ? '請說明這張圖片和本節課程的關聯。' : '');
    if (!question || chatLoading) return;

    invalidateLectureDetailCache();
    const currentTime = Math.floor(getPlayerCurrentTime());
    setChatLoading(true);

    try {
      const imageUrl = attachment ? await readChatImage(attachment) : '';
      logEvent(lectureId, 'question_asked', { timestamp: currentTime, question });
      setChatMessages(prev => [...prev, { role: 'user', text: question, imageUrl }]);
      if (questionOverride == null) {
        if (!attachment) setChatInput('');
        setChatImageError('');
      }
      const res = await fetch(`${API_URL}/ai/chat`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          lecture_id: parseInt(lectureId),
          question,
          video_timestamp: currentTime,
          ...(attachment ? { image: { mime_type: attachment.type, data: imageUrl.split(',')[1] } } : {}),
        }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        throw new Error(typeof data?.detail === 'string' ? data.detail : '助教暫時無法回應，請稍後再試。');
      }
      if (attachment) {
        setChatInput('');
        setChatImage(null);
      }
      setChatMessages(prev => [...prev, { role: 'assistant', text: data.answer || '（助教無法回應）' }]);
    } catch (err) {
      setChatMessages(prev => [...prev, { role: 'assistant', text: err.message || '助教暫時無法回應，請稍後再試。' }]);
    } finally {
      setChatLoading(false);
    }
  }

  function handlePauseHelpResponse(needsHelp) {
    if (!pauseHelpPrompt) return;
    const timestamp = pauseHelpPrompt.timestamp;
    setPauseHelpPrompt(null);
    logEvent(lectureId, 'pause_help_response', {
      timestamp,
      needs_help: needsHelp,
    });
    if (!needsHelp) return;

    const timestampStr = formatVideoTime(timestamp);
    handleAskQuestion(`我在影片 ${timestampStr} 這裡遇到問題，請根據這個時間點附近的課程內容，用簡單的方式一步一步講解。`);
  }

  // 即時發問：自動帶入目前影片時間點，請助教講解現在教的內容
  function handleQuickAskCurrentMoment() {
    if (chatLoading) return;
    const currentTime = Math.floor(getPlayerCurrentTime());
    const minutes = Math.floor(currentTime / 60);
    const seconds = currentTime % 60;
    const timestampStr = `${minutes}:${String(seconds).padStart(2, '0')}`;
    const question = `請講解一下現在影片播放到 ${timestampStr} 這段在教什麼內容？`;
    handleAskQuestion(question);
  }

  function getQuestionOptions(question) {
    const options = question?.options_json;
    if (Array.isArray(options)) return options;
    if (typeof options === 'string') {
      try {
        const parsed = JSON.parse(options);
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    }
    return [];
  }

  function scrollToPractice() {
    setWelcomeReminder(false);
    setLeavePrompt(null);
    practiceSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function openPracticeQuestion(question) {
    if (!question) return;
    cancelPauseHelp();
    suppressNextPauseEventRef.current = true;
    playerRef.current?.pauseVideo?.();
    shownQuestionIdsRef.current.add(question.id);
    activeQuestionRef.current = question;
    setActiveQuestion(question);
    setQuestionOrigin('practice');
    setSelectedAnswer(question.last_attempt?.selected_answer || '');
    setQuestionFeedback(question.learning_status === 'completed'
      ? {
          is_correct: question.last_attempt?.is_correct,
          correct_answer: question.last_attempt?.correct_answer,
          explanation: question.explanation,
        }
      : null);
  }

  async function skipActiveQuestion() {
    if (!activeQuestion || questionSubmitting || questionFeedback) return;
    setQuestionSubmitting(true);
    try {
      const currentTime = getPlayerCurrentTime(activeQuestion.source_timestamp);
      const res = await fetch(`${API_URL}/questions/${activeQuestion.id}/skip`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          lecture_id: parseInt(lectureId),
          video_time: currentTime,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.detail || '無法保留待作答狀態');
      }
      invalidateLectureDetailCache();
      setQuestions(current => current.map(question => (
        question.id === activeQuestion.id
          ? { ...question, learning_status: 'skipped', was_skipped: true }
          : question
      )));
      logEvent(lectureId, 'question_skipped', {
        question_id: activeQuestion.id,
        timestamp: Math.floor(currentTime),
      });
      activeQuestionRef.current = null;
      setActiveQuestion(null);
      setSelectedAnswer('');
      setQuestionFeedback(null);
      if (playerRef.current?.getPlayerState?.() !== PLAYER_STATE.ENDED) {
        playerRef.current?.playVideo?.();
      }
    } catch (err) {
      setQuestionFeedback({ error: err.message || '稍後再試' });
    } finally {
      setQuestionSubmitting(false);
    }
  }

  async function submitQuestionAnswer() {
    if (!activeQuestion || !selectedAnswer || questionSubmitting) return;
    if (!token) {
      setQuestionFeedback({
        is_correct: false,
        error: '請先登入，系統才能儲存作答紀錄。',
      });
      return;
    }
    setQuestionSubmitting(true);

    const currentTime = getPlayerCurrentTime(activeQuestion.source_timestamp);

    try {
      const res = await fetch(`${API_URL}/questions/${activeQuestion.id}/attempt`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          lecture_id: parseInt(lectureId),
          selected_answer: selectedAnswer,
          video_time: Math.max(0, Math.floor(currentTime)),
        }),
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.detail || '作答紀錄儲存失敗');
      }
      invalidateLectureDetailCache();
      const data = await res.json();
      setQuestionFeedback(data);
      completedQuestionIdsRef.current.add(activeQuestion.id);
      setQuestions(current => current.map(question => (
        question.id === activeQuestion.id
          ? {
              ...question,
              learning_status: 'completed',
              was_skipped: false,
              last_attempt: {
                selected_answer: selectedAnswer,
                is_correct: data.is_correct,
                correct_answer: data.correct_answer,
                video_time: currentTime,
                answered_at: data.attempt?.answered_at,
              },
            }
          : question
      )));
      logEvent(lectureId, 'question_answered', {
        question_id: activeQuestion.id,
        selected_answer: selectedAnswer,
        is_correct: data.is_correct,
        timestamp: Math.floor(currentTime),
      });
    } catch (err) {
      setQuestionFeedback({
        is_correct: false,
        error: err.message || '作答失敗，請稍後再試',
      });
    } finally {
      setQuestionSubmitting(false);
    }
  }

  async function resetDemoQuestions() {
    if (!token || resettingQuestions) return;
    setResettingQuestions(true);
    setResetMessage('');

    try {
      const res = await fetch(`${API_URL}/lectures/${lectureId}/question-attempts`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}));
        throw new Error(errorData.detail || '重置測驗失敗');
      }

      invalidateLectureDetailCache();
      shownQuestionIdsRef.current = new Set();
      completedQuestionIdsRef.current = new Set();
      setQuestions(current => current.map(question => ({
        ...question,
        learning_status: 'unanswered',
        was_skipped: false,
        last_attempt: null,
      })));
      activeQuestionRef.current = null;
      setActiveQuestion(null);
      setSelectedAnswer('');
      setQuestionFeedback(null);
      if (!timedQuestionsEnabledRef.current) {
        setResetMessage('已重置作答紀錄。');
        return;
      }
      setResetMessage('已重置測驗，題目可以重新跳出。');

      let timedQuestions = questionsRef.current;
      if (!timedQuestions.length) {
        timedQuestions = await fetchLectureQuestions(lectureId, undefined, token);
        questionsRef.current = timedQuestions;
        setQuestions(timedQuestions);
      }

      const firstQuestion = timedQuestions.find(question =>
        questionPlaybackTime(question) !== null
      );
      if (!firstQuestion) {
        throw new Error('這個小節目前沒有設定時間點的題目');
      }

      if (firstQuestion) {
        const triggerTime = questionPlaybackTime(firstQuestion);
        if (playerRef.current && playerReadyRef.current) {
          ignoreSeekUntilRef.current = Date.now() + 3000;
          lastObservedTimeRef.current = triggerTime;
          lastObservedAtRef.current = Date.now();
          lastPlayerStateRef.current = window.YT?.PlayerState?.PAUSED ?? 2;
          playerRef.current.seekTo(triggerTime, true);
        }
        showTimedQuestion(firstQuestion, triggerTime);
      }
    } catch (err) {
      setResetMessage(err.message || '重置測驗失敗');
    } finally {
      setResettingQuestions(false);
    }
  }

  function continueAfterQuestion() {
    const shouldResume = questionOrigin === 'timed'
      || activeQuestion?.learning_status !== 'completed';
    activeQuestionRef.current = null;
    setActiveQuestion(null);
    setSelectedAnswer('');
    setQuestionFeedback(null);
    if (shouldResume && playerRef.current?.getPlayerState?.() !== PLAYER_STATE.ENDED) {
      playerRef.current?.playVideo?.();
    }
  }

  const htmlPlaybackUrl = playerMode === 'local'
    ? mediaInfo?.playback_url
    : backupInfo?.playback_url;

  return (
    <div className="learning-shell h-screen overflow-hidden flex flex-col bg-[#f4f5fa]">

      {/* 三欄主體 */}
      <div className="learning-body flex flex-1 overflow-hidden">

        {/* 左側：知識點清單與課堂練習 */}
        <aside className="knowledge-aside w-60 flex-shrink-0 bg-white border-r border-slate-200 flex flex-col">
          <div className="knowledge-aside-header flex-shrink-0">
            <div className="knowledge-back-links">
              <Link to={`/course/${id}`} className="knowledge-back-link">
                <span aria-hidden="true">←</span>
                返回課程
              </Link>
              {reviewPoint && (
                <Link
                  to={{ pathname: '/review', search: `?${new URLSearchParams({ course: id })}`, hash: `#${reviewPoint}` }}
                  className="knowledge-back-link"
                >
                  <span aria-hidden="true">←</span>
                  返回複習中心
                </Link>
              )}
            </div>
            <div className="knowledge-heading">
              <span className="knowledge-heading-icon" aria-hidden="true">知</span>
              <div>
                <h2>課程知識點</h2>
                <p>選擇章節，影片會跳至對應位置</p>
              </div>
            </div>
          </div>
          <div ref={knowledgeListRef} className="knowledge-list flex-1 overflow-y-auto">
            {loading ? (
              <p className="knowledge-empty">正在整理知識點…</p>
            ) : knowledgePoints.length === 0 ? (
              <p className="knowledge-empty">這個小節目前沒有知識點</p>
            ) : (
              knowledgePoints.map((p, i) => (
                <button
                  key={p.id || i}
                  ref={activeKp === i ? activeKnowledgePointRef : null}
                  type="button"
                  onClick={() => seekToKnowledgePoint(p.start_time)}
                  aria-pressed={activeKp === i}
                  aria-current={activeKp === i ? 'true' : undefined}
                  className={`knowledge-point-card ${activeKp === i ? 'is-active' : ''}`}
                >
                  <span className="knowledge-point-index" aria-hidden="true">
                    {String(i + 1).padStart(2, '0')}
                  </span>
                  <span className="knowledge-point-content">
                    <span className="knowledge-point-title">{p.title || `知識點 ${i + 1}`}</span>
                    {activeKp === i && <span className="knowledge-playing-label">目前播放</span>}
                    <span className="knowledge-point-description">
                      {p.description || '這個知識點目前沒有補充說明'}
                    </span>
                  </span>
                  <span className="knowledge-point-meta">
                    {p.start_time !== null && p.start_time !== undefined && p.start_time !== '' && (
                      <span className="knowledge-time">
                        <span className="knowledge-play-icon" aria-hidden="true" />
                        {formatVideoTime(p.start_time)}
                      </span>
                    )}
                    <span className="knowledge-arrow" aria-hidden="true">›</span>
                  </span>
                  {i < knowledgePoints.length - 1 && (
                    <span className="knowledge-connector" aria-hidden="true" />
                  )}
                </button>
              ))
            )}
          </div>

          <section ref={practiceSectionRef} className="classroom-practice" aria-labelledby="classroom-practice-title">
            <div className="classroom-practice-header">
              <div>
                <p className="eyebrow">Classroom practice</p>
                <h2 id="classroom-practice-title">課堂練習</h2>
              </div>
              <div className="classroom-practice-counts">
                <span>待作答 <strong>{pendingQuestions.length}</strong> 題</span>
              </div>
            </div>

            {!pendingQuestions.length ? (
              <p className="classroom-practice-empty">目前沒有待作答的題目。</p>
            ) : (
              <div className="classroom-practice-list">
                {pendingQuestions.map((question, index) => {
                  const timestamp = questionPlaybackTime(question);
                  return (
                    <article key={question.id} className="classroom-practice-row">
                      <div className="classroom-practice-number">{index + 1}</div>
                      <div className="classroom-practice-content">
                        <div className="classroom-practice-meta">
                          <span>{timestamp === null ? '片尾練習' : formatVideoTime(timestamp)}</span>
                          <span className="status-pending">{question.learning_status === 'skipped' ? '稍後作答' : '尚未作答'}</span>
                        </div>
                        <p>{question.question_text}</p>
                      </div>
                      <div className="classroom-practice-actions">
                        <button type="button" onClick={() => openPracticeQuestion(question)}>
                          開始作答
                        </button>
                        {timestamp !== null && (
                          <button type="button" className="secondary" onClick={() => seekToTime(timestamp, 'classroom_practice')}>
                            跳至時間點
                          </button>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </aside>

        {/* 中間：影片 + Tab 面板 */}
        <main className="learning-main flex-1 overflow-y-auto flex flex-col p-4 gap-4 min-w-0">
          {error && <div className="auth-error">{error}</div>}
          <div className="lecture-player-shell flex-shrink-0 aspect-video bg-black rounded-[22px] shadow-xl shadow-slate-300/40 overflow-hidden">
            {(videoId || htmlPlaybackUrl || videoError) ? (
              <div className="relative w-full h-full">
                <div
                  ref={youtubeContainerRef}
                  style={{
                    display: playerMode === 'youtube' ? 'block' : 'none',
                    width: '100%',
                    height: '100%',
                  }}
                />
                {playerMode !== 'youtube' && (
                  <video
                    ref={htmlVideoRef}
                    src={htmlPlaybackUrl}
                    controls
                    playsInline
                    preload="metadata"
                    className="w-full h-full bg-black"
                  >
                    你的瀏覽器不支援 HTML5 影片播放器。
                  </video>
                )}
                {videoError && playerMode === 'youtube' && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/85 px-6 text-center text-white">
                    <p className="text-sm font-semibold">{videoError}</p>
                    <p className="max-w-md text-xs text-slate-300">
                      {backupInfo?.status === 'completed' && backupInfo.playback_url
                        ? '正在切換至備份影片…'
                        : '目前沒有可用的備份影片。'}
                    </p>
                    {videoId && <a className="player-error-link" href={`https://www.youtube.com/watch?v=${videoId}`} target="_blank" rel="noreferrer">用 YouTube 開啟</a>}
                  </div>
                )}
              </div>
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center gap-3 text-slate-400 text-sm" role={loading ? 'status' : undefined}>
                {loading && <div className="ld-flip" aria-hidden="true" />}
                {loading ? '載入影片中...' : '無影片資料'}
              </div>
            )}
          </div>

          <div className="flex-shrink-0 bg-white rounded-2xl shadow-sm overflow-hidden">
            <div className="flex border-b border-slate-100">
              {[
                { key: 'summary', label: '✨ AI 摘要' },
                { key: 'mindmap', label: '🗺️ 心智圖' },
                { key: 'notes', label: '📝 我的筆記' },
              ].map(tab => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setActiveTab(tab.key)}
                  className={`px-6 py-3 text-sm font-medium border-b-2 transition-colors ${activeTab === tab.key
                    ? 'border-blue-500 text-blue-600'
                    : 'border-transparent text-slate-500 hover:text-slate-700'
                    }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <div className="p-5">
              {activeTab === 'summary' && (
                <>
                  {summaryError && (
                    <p className="mb-3 text-sm text-red-600" role="alert">
                      摘要載入失敗：{summaryError}
                    </p>
                  )}
                  <p className="text-slate-600 text-sm leading-relaxed">
                    {loading ? '載入中...' : summary || '無摘要資料'}
                  </p>
                </>
              )}
              {activeTab === 'mindmap' && (
                loading ? (
                  <p className="text-slate-400 text-sm">正在載入心智圖...</p>
                ) : mindmapMarkdown ? (
                  <div className="w-full h-[420px] overflow-hidden rounded-xl border border-slate-100 bg-slate-50">
                    <svg ref={mindmapSvgRef} className="w-full h-full" />
                  </div>
                ) : (
                  <p className="text-slate-400 text-sm">無心智圖資料</p>
                )
              )}
              {activeTab === 'notes' && (
                <div className="space-y-4">
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => {
                        if (showNoteInput) {
                          // 收起輸入框
                          setShowNoteInput(false);
                          setNoteTitle('');
                          setNoteContent('');

                          // 恢復影片
                          resumeVideoAfterNote();
                        } else {
                          // 開啟輸入框
                          pauseVideoForNote();
                          setShowNoteInput(true);
                        }
                      }}
                      className="rounded-lg bg-blue-500 px-4 py-2 text-sm font-semibold text-white"
                    >
                      {showNoteInput ? '收起' : '+ 新增筆記'}
                    </button>
                  </div>
                  {showNoteInput && (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">

                      <input
                        type="text"
                        value={noteTitle}
                        onChange={e => setNoteTitle(e.target.value)}
                        placeholder="標題（可選）"
                        className="mb-3 w-full rounded-lg border p-2"
                      />

                      <textarea
                        value={noteContent}
                        onChange={e => setNoteContent(e.target.value)}
                        placeholder="輸入筆記內容..."
                        rows={4}
                        className="w-full rounded-lg border p-3"
                      />
                      <div className="flex justify-end">
                        <button
                          type="button"
                          onClick={createNote}
                          disabled={!noteContent.trim()}
                          className="mt-3 rounded-lg bg-blue-500 px-4 py-2 text-white disabled:bg-slate-300"
                        >
                          儲存筆記
                        </button>
                      </div>
                    </div>
                  )}

                  {notes.length === 0 ? (
                    <p className="py-6 text-center text-sm text-slate-400">
                      目前沒有筆記
                    </p>
                  ) : (
                    notes.map(note => (
                      <article
                        key={note.id}
                        onClick={() => {
                          if (editingNoteId !== note.id) {
                            pauseVideoForNote();

                            setEditingNoteId(note.id);
                            setEditTitle(note.title || '');
                            setEditContent(note.content);

                          }
                        }}
                        className="relative cursor-pointer rounded-xl border border-slate-200 bg-white p-4 hover:bg-slate-50"
                      >
                        {editingNoteId === note.id ? (
                          <div onClick={e => e.stopPropagation()}>

                            <input
                              value={editTitle}
                              onChange={e => setEditTitle(e.target.value)}
                              className="mb-2 w-full rounded border p-2"
                              placeholder="標題（可選）"
                            />

                            <textarea
                              value={editContent}
                              onChange={e => setEditContent(e.target.value)}
                              className="w-full rounded border p-2"
                              rows={4}
                            />

                            <div className="mt-2 flex justify-end gap-2">
                              <button
                                onClick={() => {
                                  setEditingNoteId(null);
                                  resumeVideoAfterNote();
                                }}
                                className="rounded bg-slate-300 px-3 py-1"
                              >
                                取消
                              </button>
                              <button
                                onClick={() => updateNote(note.id, editTitle, editContent)}
                                className="rounded bg-blue-500 px-3 py-1 text-white"
                              >
                                儲存
                              </button>
                            </div>

                          </div>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteNote(note.id);
                              }}
                              className="absolute right-3 top-3 text-slate-400 hover:text-red-500"
                            >
                              🗑️
                            </button>
                            {note.title && (
                              <>
                                <h3 className="text-base font-semibold text-slate-800">
                                  {note.title}
                                </h3>
                                <div className="my-2 border-t border-slate-100" />
                              </>
                            )}

                            <p className="whitespace-pre-wrap text-sm">
                              {note.content}
                            </p>
                            <button
                              type="button"
                              title="跳轉到影片此時間"
                              onClick={(e) => {
                                e.stopPropagation();
                                seekToNote(note.video_timestamp);
                              }}
                              className="
                                mt-3 inline-flex items-center gap-1
                                rounded-md bg-slate-100
                                px-2 py-1
                                text-xs text-slate-500
                                transition
                                hover:bg-blue-100
                                hover:text-blue-600
                              "
                            >
                              影片時間：
                              {Math.floor(note.video_timestamp / 60)}:
                              {String(note.video_timestamp % 60).padStart(2, '0')}
                            </button>
                            <p className="absolute bottom-3 right-4 text-xs text-slate-400">
                              上次修改時間：
                              {new Date(note.updated_at).toLocaleString()}
                            </p>
                          </>
                        )}
                      </article>
                    ))
                  )}
                </div>
              )}
            </div>
          </div>
        </main>

        {/* 右側：學習進度與 AI 助教 */}
        <div className="lecture-side">
          <section className="lecture-progress-card" aria-labelledby="lecture-progress-title">
            <div className="lecture-progress-summary">
              <span id="lecture-progress-title">學習進度</span>
              {isCompleted ? (
                <strong className="is-complete" title="已完成" aria-label="已完成">✓</strong>
              ) : <strong>{watchedPercent}%</strong>}
            </div>
            {!isCompleted && (
              <div
                className="lecture-progress-track"
                role="progressbar"
                aria-label="本小節觀看進度"
                aria-valuemin="0"
                aria-valuemax="100"
                aria-valuenow={watchedPercent}
              >
                <span style={{ width: `${watchedPercent}%` }} />
              </div>
            )}
            {endQuestionCount > 0 && (
              <div className="lecture-demo-tools">
                <button type="button" onClick={scrollToPractice}>前往片尾練習（{endQuestionCount} 題）</button>
              </div>
            )}
            {userProfile?.email === 'teststudent@example.com' && (
              <div className="lecture-demo-tools">
                <button
                  type="button"
                  onClick={resetDemoQuestions}
                  disabled={resettingQuestions}
                  title="清除這個 demo 帳號在本小節的作答紀錄"
                >
                  {resettingQuestions ? '重置中…' : '重置測驗'}
                </button>
                {resetMessage && <span title={resetMessage}>{resetMessage}</span>}
              </div>
            )}
          </section>
          <aside className="assistant-aside" aria-label="AI 課程助教">
            <div
              className={`assistant-feed${chatInitialized && !chatMessages.length ? ' is-empty' : ''}`}
              ref={chatFeedRef}
            >
              <div className="assistant-thread" role="log" aria-label="助教對話">
                {!chatInitialized ? (
                  <p className="assistant-muted">載入聊天紀錄中…</p>
                ) : chatMessages.length === 0 ? (
                  <div className="assistant-welcome">
                    <img className="assistant-mark" src={assistantUniversityMark} alt="逢甲大學校徽" width="56" height="56" />
                    <h3>{userProfile?.name ? `${userProfile.name}，` : ''}儘管發問吧！</h3>
                  </div>
                ) : chatMessages.map((msg, i) => (
                  <div key={i} className={`assistant-message is-${msg.role === 'assistant' ? 'tutor' : 'student'}`}>
                    {msg.role === 'assistant' && <span className="assistant-message-label">AI 助教</span>}
                    {msg.imageUrl && <img className="assistant-message-image" src={msg.imageUrl} alt="提問附圖" />}
                    <p>{msg.text}</p>
                  </div>
                ))}
              </div>
              {pauseHelpPrompt && (
                <div className="assistant-help">
                  <strong>影片已暫停 30 秒，需要幫忙嗎？</strong>
                  <p>目前位置 {formatVideoTime(pauseHelpPrompt.timestamp)}</p>
                  <div className="assistant-help-actions">
                    <button
                      type="button"
                      className="assistant-primary"
                      onClick={() => handlePauseHelpResponse(true)}
                      disabled={chatLoading}
                    >
                      是，請教我
                    </button>
                    <button type="button" onClick={() => handlePauseHelpResponse(false)}>先不用</button>
                  </div>
                </div>
              )}
              {chatLoading && (
                <p className="assistant-thinking" role="status">
                  <TypingDots />
                  助教思考中…
                </p>
              )}
            </div>
            <div className="assistant-suggestions" aria-label="提問捷徑">
              <button type="button" onClick={handleQuickAskCurrentMoment} disabled={chatLoading}>
                這段在教什麼？
              </button>
              <button type="button" disabled={chatLoading} onClick={() => handleAskQuestion('請整理目前這段影片的重點。')}>
                整理這段的重點
              </button>
              <button type="button" disabled={chatLoading} onClick={() => handleAskQuestion('請用一個例子說明這段影片的主要概念。')}>
                用例子解釋這段
              </button>
            </div>
            <div className="assistant-composer">
              {chatImage && (
                <div className="assistant-attachment">
                  {chatImagePreview && <img src={chatImagePreview} alt="待送出的圖片" />}
                  <span title={chatImage.name}>{chatImage.name}</span>
                  <button type="button" aria-label="移除圖片" onClick={() => {
                    setChatImage(null);
                    setChatImageError('');
                  }} disabled={chatLoading}>×</button>
                </div>
              )}
              {chatImageError && <p className="assistant-attachment-error" role="alert">{chatImageError}</p>}
              <form
                className="assistant-form"
                onSubmit={event => {
                  event.preventDefault();
                  handleAskQuestion();
                }}
              >
                <input
                  ref={chatImageInputRef}
                  type="file"
                  accept={CHAT_IMAGE_TYPES.join(',')}
                  aria-label="選擇圖片"
                  onChange={selectChatImage}
                  hidden
                />
                <button
                  type="button"
                  className="assistant-attach-button"
                  aria-label="附加圖片"
                  title="附加圖片（JPG、PNG、WebP，最多 4 MB）"
                  disabled={chatLoading}
                  onClick={() => chatImageInputRef.current?.click()}
                >＋</button>
                <input
                  aria-label="輸入課程相關問題"
                  placeholder="輸入課程相關問題…"
                  value={chatInput}
                  onChange={e => setChatInput(e.target.value)}
                  disabled={chatLoading}
                />
                <button
                  type="submit"
                  disabled={chatLoading || (!chatInput.trim() && !chatImage)}
                  className="assistant-primary"
                  aria-label="送出"
                >
                  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="M12 19V5m-6 6 6-6 6 6" />
                  </svg>
                </button>
              </form>
            </div>
          </aside>
        </div>
      </div>

      {activeQuestion && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center px-4">
          <div className="w-full max-w-xl bg-white rounded-2xl shadow-2xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold text-blue-500 mb-1">課堂練習</p>
                  <h3 className="text-lg font-bold text-slate-800">
                    {activeQuestion.learning_status === 'completed' ? '原本的作答結果' : questionOrigin === 'timed' ? '影片時間到，要現在作答嗎？' : '完成這道課堂練習'}
                  </h3>
                </div>
                <span className="text-xs font-mono text-slate-400">
                  {Math.floor(Number(activeQuestion.source_timestamp) || 0)} 秒
                </span>
              </div>
            </div>

            <div className="p-6 space-y-4">
              <p className="text-sm font-semibold text-slate-800 leading-relaxed">
                {activeQuestion.question_text}
              </p>

              <div className="space-y-2">
                {getQuestionOptions(activeQuestion).map((option, index) => {
                  const optionKey = option.trim().charAt(0).toUpperCase() || String.fromCharCode(65 + index);
                  const isSelected = selectedAnswer === optionKey;
                  return (
                    <button
                      key={`${activeQuestion.id}-${optionKey}`}
                      type="button"
                      disabled={!!questionFeedback}
                      onClick={() => setSelectedAnswer(optionKey)}
                      className={`w-full text-left rounded-xl border px-4 py-3 text-sm transition ${isSelected
                        ? 'border-blue-400 bg-blue-50 text-blue-700'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-blue-300 hover:bg-blue-50'
                        } ${questionFeedback ? 'cursor-default' : ''}`}
                    >
                      {option}
                    </button>
                  );
                })}
              </div>

              {questionFeedback && (
                <div className={`rounded-xl px-4 py-3 text-sm ${questionFeedback.error
                  ? 'bg-red-50 text-red-700 border border-red-100'
                  : questionFeedback.is_correct
                    ? 'bg-green-50 text-green-700 border border-green-100'
                    : 'bg-amber-50 text-amber-700 border border-amber-100'
                  }`}>
                  {questionFeedback.error ? (
                    <p className="font-semibold">{questionFeedback.error}</p>
                  ) : (
                    <>
                      <p className="font-bold mb-1">
                        {questionFeedback.is_correct ? '答對了！' : `答錯了，正確答案是 ${questionFeedback.correct_answer}`}
                      </p>
                      {questionFeedback.explanation && (
                        <p className="leading-relaxed">{questionFeedback.explanation}</p>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>

            <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex justify-end gap-3">
              {!questionFeedback ? (
                <>
                  <button
                    type="button"
                    onClick={skipActiveQuestion}
                    disabled={questionSubmitting}
                    className="px-5 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 text-sm font-bold hover:bg-slate-100 transition"
                  >
                    稍後再答
                  </button>
                  <button
                    type="button"
                    onClick={submitQuestionAnswer}
                    disabled={!selectedAnswer || questionSubmitting}
                    className="px-5 py-2 rounded-xl bg-blue-500 text-white text-sm font-bold disabled:bg-slate-300 hover:bg-blue-400 transition"
                  >
                    {questionSubmitting ? '送出中...' : '立即作答'}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={continueAfterQuestion}
                  className="px-5 py-2 rounded-xl bg-slate-800 text-white text-sm font-bold hover:bg-slate-700 transition"
                >
                  {hasVideoEnded && questionOrigin === 'practice' ? '返回練習列表' : '繼續播放'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {welcomeReminder && skippedQuestionCount > 0 && !activeQuestion && (
        <div className="practice-dialog-backdrop">
          <div className="practice-dialog" role="dialog" aria-modal="true" aria-labelledby="welcome-practice-title">
            <h3 id="welcome-practice-title">歡迎回來！</h3>
            <p>你上次還有 {skippedQuestionCount} 題課堂練習尚未完成，記得完成這些題目。</p>
            <div>
              <button type="button" className="secondary" onClick={() => setWelcomeReminder(false)}>稍後再說</button>
              <button type="button" onClick={scrollToPractice}>前往作答</button>
            </div>
          </div>
        </div>
      )}

      {leavePrompt && (
        <div className="practice-dialog-backdrop">
          <div className="practice-dialog" role="dialog" aria-modal="true" aria-labelledby="leave-practice-title">
            <h3 id="leave-practice-title">你還有 {skippedQuestionCount} 題課堂練習尚未完成！</h3>
            <p>未完成的題目將會保留，下次進入課程時仍會提醒你作答。</p>
            <div>
              <button type="button" className="secondary" onClick={() => {
                allowLeaveRef.current = true;
                window.location.assign(leavePrompt.href);
              }}>仍要離開</button>
              <button type="button" onClick={scrollToPractice}>返回完成題目</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default LectureDetail;
