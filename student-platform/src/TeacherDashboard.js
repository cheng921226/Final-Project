import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { managementFetch as fetch } from './managementDataCache';

const API_URL = 'https://final-project-hc7h.onrender.com';

function formatDuration(seconds) {
  const value = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(value / 60);
  const remainder = Math.floor(value % 60);
  return `${minutes}:${String(remainder).padStart(2, '0')}`;
}

function formatDate(value) {
  if (!value) return '尚無活動';
  return new Intl.DateTimeFormat('zh-TW', {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

const studentCollator = new Intl.Collator('zh-TW', {
  numeric: true,
  sensitivity: 'base',
});

const CLASS_GRADE_ORDER = { 一: 1, 二: 2, 三: 3, 四: 4 };
const CLASS_SECTION_ORDER = { 甲: 1, 乙: 2, 丙: 3, 丁: 4 };

function classSortValue(name, order) {
  const marker = Object.keys(order).find(value => name.includes(value));
  return marker ? order[marker] : Number.MAX_SAFE_INTEGER;
}

function compareClassNames(left, right) {
  return classSortValue(left, CLASS_GRADE_ORDER) - classSortValue(right, CLASS_GRADE_ORDER)
    || classSortValue(left, CLASS_SECTION_ORDER) - classSortValue(right, CLASS_SECTION_ORDER)
    || studentCollator.compare(left, right);
}

const STUDENT_SORT_COLUMNS = [
  ['student_number', '學號'],
  ['name', '學生'],
  ['class_name', '班級'],
  ['completed_lectures', '完成小節'],
  ['watched_minutes', '觀看時間'],
  ['accuracy', '正確率'],
  ['mastery_rate', '掌握率'],
  ['final_score', '最終測驗成績'],
  ['course_passed', '學分狀態'],
  ['last_active', '最近活動'],
];

const RECOMMENDATION_PRIORITY = {
  high: '優先處理',
  medium: '建議改善',
  low: '持續觀察',
};

const RECOMMENDATION_CATEGORY = {
  comprehension: '理解瓶頸',
  engagement: '學習參與',
  question: '題目品質',
  class_gap: '班級差異',
};

function formatMasteryRate(rate) {
  return rate == null ? '—' : `${Number((rate * 100).toFixed(2))}%`;
}

function studentSortValue(student, key) {
  if (key === 'class_name') {
    return (student.classes || []).map(item => item.name).join('、') || null;
  }
  if (key === 'course_passed') {
    return student.course_passed ? 1 + (Number(student.credits_earned) || 0) / 100 : 0;
  }
  if (key === 'final_score') {
    return student.final_score == null ? null : Number(student.final_score);
  }
  if (key === 'last_active') {
    return student.last_active ? new Date(student.last_active).getTime() : null;
  }
  return student[key] ?? null;
}

function compareStudentValues(left, right, direction) {
  if (left === null || left === '') return right === null || right === '' ? 0 : 1;
  if (right === null || right === '') return -1;
  const comparison = typeof left === 'number' && typeof right === 'number'
    ? left - right
    : studentCollator.compare(String(left), String(right));
  return direction === 'asc' ? comparison : -comparison;
}

function SortableStudentHeader({ columnKey, label, sort, onSort }) {
  const active = sort.key === columnKey;
  const directionLabel = active && sort.direction === 'asc' ? '升冪' : active ? '降冪' : '未排序';
  return (
    <th aria-sort={active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button
        type="button"
        className={`student-sort-button ${active ? 'active' : ''}`}
        onClick={() => onSort(columnKey)}
        title={`${label}：${directionLabel}，點擊切換排序`}
      >
        <span>{label}</span>
        <span className="student-sort-icon" aria-hidden="true">{active ? (sort.direction === 'asc' ? '↑' : '↓') : '↕'}</span>
      </button>
    </th>
  );
}

function MetricCard({ label, value, note, tone = 'violet' }) {
  return (
    <article className={`teacher-metric teacher-metric-${tone}`}>
      <p>{label}</p>
      <strong>{value}</strong>
      <span>{note}</span>
    </article>
  );
}

export function HotspotTimeline({ title, subtitle, items = [], type, timelineEnd }) {
  const sortedItems = [...items].sort((a, b) => a.start - b.start);
  const [selectedStart, setSelectedStart] = useState(null);
  const selected = sortedItems.find(item => item.start === selectedStart) || sortedItems[0];
  const max = Math.max(...items.map(item => item.count), 1);
  const end = Math.max(timelineEnd || 0, ...items.map(item => item.end), 30);
  return (
    <section className={`teacher-panel hotspot-panel hotspot-panel-${type}`}>
      <div className="panel-title">
        <div><h3>{title}</h3><p>{subtitle}</p></div>
        <span className={`panel-dot panel-dot-${type}`} />
      </div>
      {sortedItems.length ? (
        <>
          <div className="hotspot-legend"><span>熱門 {items.length} 個時段 · 每段 30 秒</span><span>柱高代表次數</span></div>
          <div className="hotspot-chart" role="group" aria-label={`${title}時間軸`}>
            <div className="hotspot-chart-grid" aria-hidden="true" />
            {sortedItems.map(item => (
              <button
                type="button"
                key={item.start}
                className="hotspot-marker"
                aria-pressed={selected?.start === item.start}
                aria-label={`${formatDuration(item.start)}–${formatDuration(item.end)}，${item.count} 次，${item.knowledge_points?.join('、') || '未設定知識點'}`}
                title={`${formatDuration(item.start)}–${formatDuration(item.end)} · ${item.count} 次`}
                onClick={() => setSelectedStart(item.start)}
                style={{ left: `${item.start / end * 100}%`, width: `${(item.end - item.start) / end * 100}%` }}
              >
                <span className="hotspot-column" style={{ height: `${Math.max(item.count / max * 100, 8)}%` }} />
              </button>
            ))}
          </div>
          <div className="hotspot-axis" aria-label="影片時間刻度">
            {[0, 1, 2, 3, 4].map(tick => <span key={tick}>{formatDuration(end * tick / 4)}</span>)}
          </div>
          <p className="hotspot-axis-note">影片時間 · 刻度至兩類熱門時段的最晚位置</p>
          <div className="hotspot-detail" aria-live="polite" aria-atomic="true">
            <div><span className="hotspot-time">{formatDuration(selected.start)}–{formatDuration(selected.end)}</span><strong>{selected.count} 次</strong></div>
            <p>{selected.knowledge_points?.length ? selected.knowledge_points.join('、') : '未設定知識點'}</p>
          </div>
          <p className="hotspot-hint">點選柱狀熱點查看詳細資訊；空白處不代表沒有事件。</p>
        </>
      ) : <div className="teacher-empty compact">目前還沒有足夠的事件資料</div>}
    </section>
  );
}

export default function TeacherDashboard() {
  const [data, setData] = useState(null);
  const [courseId, setCourseId] = useState('');
  const [lectureId, setLectureId] = useState('all');
  const [loading, setLoading] = useState(true);
  const [filterPanelFixed, setFilterPanelFixed] = useState(false);
  const filterPanelRef = useRef(null);
  const [error, setError] = useState('');
  const [showAllQuestions, setShowAllQuestions] = useState(false);
  const [selectedStudentIds, setSelectedStudentIds] = useState([]);
  const [showEmailPreview, setShowEmailPreview] = useState(false);
  const [emailPreview, setEmailPreview] = useState({ subject: '', body: '' });
  const [exportingRoster, setExportingRoster] = useState(false);
  const [studentKeyword, setStudentKeyword] = useState('');
  const [classFilter, setClassFilter] = useState('all');
  const [creditFilter, setCreditFilter] = useState('all');
  const [learningFilter, setLearningFilter] = useState('all');
  const [studentSort, setStudentSort] = useState({ key: 'student_number', direction: 'asc' });
  const [recommendationDays, setRecommendationDays] = useState({});
  const [snoozingRecommendationId, setSnoozingRecommendationId] = useState('');
  const [recommendationMessage, setRecommendationMessage] = useState('');
  const [generatingAiRecommendation, setGeneratingAiRecommendation] = useState(false);

  useEffect(() => {
    const filterPanel = filterPanelRef.current;
    if (!filterPanel || loading) return undefined;

    const stickyStart = filterPanel.getBoundingClientRect().top + window.scrollY - 82;
    const updatePosition = () => setFilterPanelFixed(window.scrollY >= stickyStart);
    updatePosition();
    window.addEventListener('scroll', updatePosition, { passive: true });
    window.addEventListener('resize', updatePosition);
    return () => {
      window.removeEventListener('scroll', updatePosition);
      window.removeEventListener('resize', updatePosition);
    };
  }, [data?.courses?.length, loading]);

  useEffect(() => {
    setShowAllQuestions(false);
    setSelectedStudentIds([]);
    setShowEmailPreview(false);
    setEmailPreview({ subject: '', body: '' });
    setStudentKeyword('');
    setClassFilter('all');
    setCreditFilter('all');
    setLearningFilter('all');
    setStudentSort({ key: 'student_number', direction: 'asc' });
    setRecommendationMessage('');
  }, [courseId, lectureId]);

  useEffect(() => {
    setSelectedStudentIds([]);
  }, [studentKeyword, classFilter, creditFilter, learningFilter]);

  const course = useMemo(
    () => data?.courses?.find(item => String(item.id) === courseId),
    [data, courseId]
  );

  const selectedLecture = useMemo(
    () => lectureId === 'all'
      ? null
      : course?.lectures?.find(item => String(item.id) === lectureId),
    [course, lectureId]
  );

  const students = useMemo(() => {
    const courseStudents = course?.students || [];
    if (!selectedLecture) return courseStudents;
    const courseStudentMap = new Map(courseStudents.map(student => [student.id, student]));
    return (selectedLecture.students || []).map(student => ({ ...courseStudentMap.get(student.id), ...student }));
  }, [course, selectedLecture]);
  const classOptions = useMemo(() => {
    const classes = new Map();
    students.forEach(student => (student.classes || []).forEach(item => classes.set(String(item.id), item.name)));
    return [...classes.entries()].sort((a, b) => compareClassNames(a[1], b[1]));
  }, [students]);
  const filteredStudents = useMemo(() => {
    const keyword = studentKeyword.trim().toLocaleLowerCase('zh-TW');
    return students.filter(student => {
      const matchesKeyword = !keyword || [student.name, student.email, student.student_number]
        .some(value => String(value || '').toLocaleLowerCase('zh-TW').includes(keyword));
      const matchesClass = classFilter === 'all' || (student.classes || []).some(item => String(item.id) === classFilter);
      const matchesCredit = creditFilter === 'all' || (creditFilter === 'earned' ? student.course_passed : !student.course_passed);
      const completed = student.total_lectures > 0 && student.completed_lectures >= student.total_lectures;
      const started = student.completed_lectures > 0 || student.watched_minutes > 0 || student.attempts > 0 || student.last_active;
      const needsAttention = !student.course_passed && (!started || (student.attempts > 0 && student.accuracy < 60));
      const matchesLearning = learningFilter === 'all'
        || (learningFilter === 'completed' && completed)
        || (learningFilter === 'in_progress' && started && !completed)
        || (learningFilter === 'not_started' && !started)
        || (learningFilter === 'needs_attention' && needsAttention);
      return matchesKeyword && matchesClass && matchesCredit && matchesLearning;
    });
  }, [students, studentKeyword, classFilter, creditFilter, learningFilter]);
  const sortedStudents = useMemo(() => filteredStudents
    .map((student, index) => ({ student, index }))
    .sort((left, right) => {
      const comparison = compareStudentValues(
        studentSortValue(left.student, studentSort.key),
        studentSortValue(right.student, studentSort.key),
        studentSort.direction
      );
      return comparison || left.index - right.index;
    })
    .map(item => item.student), [filteredStudents, studentSort]);
  const selectedStudents = useMemo(
    () => students.filter(student => selectedStudentIds.includes(student.id)),
    [students, selectedStudentIds]
  );
  const allStudentsSelected = filteredStudents.length > 0 && filteredStudents.every(student => selectedStudentIds.includes(student.id));
  const selectedStudentEmails = selectedStudents
    .map(student => student.email)
    .filter(Boolean);

  const handleToggleStudent = studentId => {
    setSelectedStudentIds(current =>
      current.includes(studentId)
        ? current.filter(id => id !== studentId)
        : [...current, studentId]
    );
  };

  const handleToggleAllStudents = () => {
    if (!filteredStudents.length) return;
    setSelectedStudentIds(current => {
      const ids = filteredStudents.map(student => student.id);
      return ids.every(id => current.includes(id))
        ? current.filter(id => !ids.includes(id))
        : [...new Set([...current, ...ids])];
    });
  };

  const handleStudentSort = key => {
    setStudentSort(current => current.key === key
      ? { key, direction: current.direction === 'asc' ? 'desc' : 'asc' }
      : { key, direction: 'asc' });
  };

  const [sendingEmails, setSendingEmails] = useState(false);

  const buildEmailDraft = () => {
    const lectureName = selectedLecture?.title;
    const courseName = course?.title || '課程';
    const emailSubject = selectedLecture
      ? `[${courseName}] 學習提醒：${lectureName}`
      : `[${courseName}] 學習提醒`;

    const emailBody = lectureName
      ? [
        '親愛的同學您好：',
        '',
        `這封信是來自「${courseName}」課程的學習提醒。`,
        '',
        `請登入平台確認「${lectureName}」的學習進度，並完成尚未完成的內容。`,
        '',
        '若您已完成相關內容，請忽略此信，或稍後再次確認學習紀錄是否已更新。',
        '',
        '如有任何問題，歡迎與授課教師聯繫。',
        '',
        '祝學習順利！',
        'AI 輔助線上學習平台',
      ].join('\n')
      : [
        '親愛的同學您好：',
        '',
        `這封信是來自「${courseName}」課程的學習提醒。`,
        '',
        '目前系統判定您尚未完成本課程的學習內容，請登入平台確認目前進度，並完成尚未完成的學習內容。',
        '',
        '若您已完成相關內容，請忽略此信，或稍後再次確認學習紀錄是否已更新。',
        '',
        '如有任何問題，歡迎與授課教師聯繫。',
        '',
        '祝學習順利！',
        'AI 輔助線上學習平台',
      ].join('\n');

    return { subject: emailSubject, body: emailBody };
  };

  const handleOpenEmailPreview = () => {
    if (!selectedStudentEmails.length) return;
    setEmailPreview(buildEmailDraft());
    setShowEmailPreview(true);
  };

  const handleSendSelectedEmails = async () => {
    if (!selectedStudentEmails.length) return;

    const token = localStorage.getItem('access_token');
    if (!token) {
      setError('請先使用教師或校園平台端帳號登入。');
      return;
    }

    const subject = emailPreview.subject.trim() || buildEmailDraft().subject;
    const body = emailPreview.body.trim() || buildEmailDraft().body;

    setSendingEmails(true);

    try {
      const response = await fetch(`${API_URL}/email/send`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          to: selectedStudentEmails,
          subject,
          body,
        }),
      });

      const responseBody = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(responseBody.detail || '寄信失敗');
      }

      setShowEmailPreview(false);
      setEmailPreview({ subject: '', body: '' });
      window.alert(`已寄送通知信給 ${selectedStudentEmails.length} 位學生`);
    } catch (err) {
      window.alert(err.message || '寄信失敗');
    } finally {
      setSendingEmails(false);
    }
  };

  const handleExportCreditRoster = async () => {
    const token = localStorage.getItem('access_token');
    if (!token || !courseId) return;

    setExportingRoster(true);
    try {
      const response = await fetch(`${API_URL}/campus/courses/${courseId}/credit-roster.csv`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!response.ok) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.detail || '匯出學分名冊失敗');
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      const courseTitle = course?.title || `課程 ${courseId}`;
      const safeCourseTitle = courseTitle.replace(/[\\/:*?"<>|]/g, '_').trim();
      link.download = `${safeCourseTitle}-學分名冊.csv`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      window.alert(err.message || '匯出學分名冊失敗');
    } finally {
      setExportingRoster(false);
    }
  };

  const handleSnoozeRecommendation = async recommendation => {
    const token = localStorage.getItem('access_token');
    if (!token || !courseId) return;
    const days = Number(recommendationDays[recommendation.id] || 3);
    setSnoozingRecommendationId(recommendation.id);
    setRecommendationMessage('');
    try {
      const response = await fetch(`${API_URL}/teacher/analytics/courses/${courseId}/recommendations/snooze`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ recommendation_id: recommendation.id, days }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.detail || '無法延後重新計算');

      setData(current => ({
        ...current,
        courses: current.courses.map(item => String(item.id) === String(courseId)
          ? {
            ...item,
            recommendations: (item.recommendations || []).filter(
              candidate => candidate.id !== recommendation.id
            ),
          }
          : item),
      }));
      setRecommendationMessage(`已暫停這項建議，${days} 天後會依最新資料重新計算。`);
    } catch (err) {
      setRecommendationMessage(err.message || '無法延後重新計算');
    } finally {
      setSnoozingRecommendationId('');
    }
  };

  const handleGenerateAiRecommendation = async () => {
    const token = localStorage.getItem('access_token');
    if (!token || !courseId || generatingAiRecommendation) return;
    setGeneratingAiRecommendation(true);
    setRecommendationMessage('');
    try {
      const response = await fetch(`${API_URL}/teacher/analytics/courses/${courseId}/ai-recommendation`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.detail || '無法產生 AI 教學建議');
      setData(current => ({
        ...current,
        courses: current.courses.map(item => String(item.id) === String(courseId)
          ? { ...item, ai_recommendation: body }
          : item),
      }));
      setRecommendationMessage('AI 教學建議已更新。');
    } catch (err) {
      setRecommendationMessage(err.message || '無法產生 AI 教學建議');
    } finally {
      setGeneratingAiRecommendation(false);
    }
  };

  useEffect(() => {
    const token = localStorage.getItem('access_token');
    if (!token) {
      setError('請先使用教師或校園平台端帳號登入。');
      setLoading(false);
      return;
    }

    fetch(`${API_URL}/teacher/analytics`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then(async response => {
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          throw new Error(
            response.status === 403
              ? '這個帳號沒有老師權限。'
              : body.detail || '無法取得課程分析資料。'
          );
        }
        return response.json();
      })
      .then(result => {
        setData(result);
        if (result.courses?.length) {
          const requestedCourseId = new URLSearchParams(window.location.search).get('course');
          const initialCourse = result.courses.find(
            item => String(item.id) === requestedCourseId
          ) || result.courses[0];
          setCourseId(String(initialCourse.id));
        }
      })
      .catch(err => setError(err.message))
      .finally(() => setLoading(false));
  }, []);

  const visibleLectures = selectedLecture ? [selectedLecture] : (course?.lectures || []);
  const visibleQuestions = selectedLecture
    ? (course?.questions || []).filter(
      question => String(question.lecture_id) === String(selectedLecture.id)
    )
    : (course?.questions || []);

  const sortedQuestions = [...visibleQuestions].sort((a, b) => {
    if (a.has_attempts === false && b.has_attempts !== false) return 1;
    if (b.has_attempts === false && a.has_attempts !== false) return -1;
    return a.accuracy - b.accuracy;
  });
  const displayedQuestions = showAllQuestions
    ? sortedQuestions
    : sortedQuestions.filter(question => question.has_attempts !== false && question.accuracy < 100).slice(0, 5);
  const visibleRecommendations = (course?.recommendations || []).filter(
    recommendation => !selectedLecture
      || !recommendation.lecture_id
      || String(recommendation.lecture_id) === String(selectedLecture.id)
  );

  if (loading) {
    return <div className="teacher-state"><div className="teacher-loader" /><p>正在整理學習數據...</p></div>;
  }

  if (error) {
    return (
      <div className="teacher-state">
        <span className="teacher-state-icon">!</span>
        <h1>無法開啟老師分析頁</h1>
        <p>{error}</p>
        <Link to="/login" className="primary-link">前往登入</Link>
      </div>
    );
  }

  if (!data?.courses?.length) {
    return (
      <div className="teacher-state">
        <span className="teacher-state-icon">＋</span>
        <h1>還沒有可分析的課程</h1>
        <p>將課程的 teacher_id 指定給這個老師帳號後，資料就會出現在這裡。</p>
      </div>
    );
  }

  const masteryScope = selectedLecture || course.summary;
  const selectedClass = classOptions.find(([id]) => id === classFilter);
  let masteryStudentCount = masteryScope.mastery_student_count;
  let masteryPassedStudents = masteryScope.mastery_passed_students;
  let masteryPassRate = masteryScope.mastery_pass_rate;
  if (selectedClass) {
    const classStudents = students.filter(student => student.mastery_rate != null
      && student.classes?.some(item => String(item.id) === classFilter));
    masteryStudentCount = classStudents.length;
    masteryPassedStudents = classStudents.filter(student => student.mastery_passed).length;
    masteryPassRate = masteryStudentCount ? masteryPassedStudents / masteryStudentCount : null;
  }

  return (
    <div className="teacher-page teacher-dashboard-page">
      {showEmailPreview && (
        <div className="email-preview-backdrop" onClick={() => setShowEmailPreview(false)}>
          <div className="email-preview" onClick={event => event.stopPropagation()}>
            <div className="email-preview-header">
              <div>
                <p>寄信預覽</p>
                <h3>{selectedStudentEmails.length} 位學生</h3>
              </div>
              <button type="button" className="email-close-button" onClick={() => setShowEmailPreview(false)} aria-label="關閉信件預覽">
                ×
              </button>
            </div>

            <div className="email-preview-body">
              <label className="email-preview-row">
                <span>主旨</span>
                <input
                  type="text"
                  value={emailPreview.subject}
                  onChange={event => setEmailPreview(current => ({ ...current, subject: event.target.value }))}
                  aria-label="信件主旨"
                />
              </label>

              <label className="email-preview-field">
                <span>信件內容</span>
                <textarea
                  value={emailPreview.body}
                  onChange={event => setEmailPreview(current => ({ ...current, body: event.target.value }))}
                  aria-label="信件內容"
                />
              </label>
            </div>

            <div className="email-preview-actions">
              <button type="button" className="email-secondary-button" onClick={() => setShowEmailPreview(false)}>
                取消
              </button>
              <button type="button" className="email-primary-button" onClick={handleSendSelectedEmails} disabled={sendingEmails}>
                {sendingEmails ? '寄信中...' : '確認寄送'}
              </button>
            </div>
          </div>
        </div>
      )}

      <header className="teacher-hero">
        <div>
          <p className="eyebrow">Teacher insight center</p>
          <h1>學習成效，一眼看懂</h1>
          <p>從觀看行為與作答表現，找到學生真正需要協助的地方。</p>
        </div>
        <div
          ref={filterPanelRef}
          className={`teacher-filters${filterPanelFixed ? ' is-fixed' : ''}`}
        >
          <label>
            <span>課程</span>
            <select
              value={courseId}
              onChange={event => {
                setCourseId(event.target.value);
                setLectureId('all');
              }}
            >
              {data.courses.map(item => (
                <option key={item.id} value={item.id}>{item.title || item.course_name || `課程 ${item.id}`}</option>
              ))}
            </select>
          </label>
          <label>
            <span>分析範圍</span>
            <select value={lectureId} onChange={event => setLectureId(event.target.value)}>
              <option value="all">全部小節</option>
              {course?.lectures.map(lecture => (
                <option key={lecture.id} value={lecture.id}>{lecture.title}</option>
              ))}
            </select>
          </label>
          {['campus', 'teacher'].includes(data.teacher?.role) && (
            <button
              type="button"
              className="teacher-mail-button campus-export-button"
              onClick={handleExportCreditRoster}
              disabled={exportingRoster || !courseId}
            >
              {exportingRoster ? '正在匯出...' : '匯出學分名冊'}
            </button>
          )}
        </div>
      </header>

      <section className="teacher-metrics">
        <MetricCard
          label="修課學生"
          value={course.summary.students}
          note={`${course.summary.active_students} 位已有學習活動`}
        />
        <MetricCard
          label="整體完成率"
          value={`${selectedLecture ? selectedLecture.completion_rate : course.summary.completion_rate}%`}
          note={selectedLecture ? selectedLecture.title : `${course.summary.lectures} 個課程小節`}
          tone="coral"
        />
        <MetricCard
          label="累積觀看"
          value={selectedLecture ? `${selectedLecture.watched_minutes} 分` : `${course.summary.watched_hours} 小時`}
          note="所有學生累積時間"
          tone="blue"
        />
        <MetricCard
          label="答題正確率"
          value={`${selectedLecture ? selectedLecture.accuracy : course.summary.question_accuracy}%`}
          note={`${selectedLecture ? selectedLecture.attempts : course.questions.reduce((sum, item) => sum + item.attempts, 0)} 次作答`}
          tone="green"
        />
        <MetricCard
          label="掌握達標率"
          value={formatMasteryRate(masteryPassRate)}
          note={masteryStudentCount
            ? `${masteryPassedStudents}／${masteryStudentCount} 位${selectedClass ? selectedClass[1] : '修課學生'}達標（掌握率 ≥ ${formatMasteryRate(masteryScope.mastery_pass_threshold)}）`
            : '尚無可計算的資料'}
          tone="green"
        />
      </section>

      <section className="teacher-panel teaching-recommendations">
        <div className="panel-title">
          <div>
            <h3>教學建議</h3>
            <p>{selectedLecture ? `${selectedLecture.title}與整體課程的數據提示` : '根據觀看行為、作答表現與班級差異產生'}</p>
          </div>
          <div className="teaching-recommendation-header-actions">
            <span className="table-count">{visibleRecommendations.length} 項</span>
            {course.can_manage !== false && (
              <button
                type="button"
                className="ai-teaching-generate-button"
                onClick={handleGenerateAiRecommendation}
                disabled={generatingAiRecommendation || !(course.recommendations || []).length}
              >
                {generatingAiRecommendation
                  ? 'AI 分析中...'
                  : course.ai_recommendation ? '重新產生 AI 建議' : '產生 AI 教學建議'}
              </button>
            )}
          </div>
        </div>
        {recommendationMessage && (
          <p className="teaching-recommendation-message" role="status">{recommendationMessage}</p>
        )}
        {course.ai_recommendation && (
          <article className="ai-teaching-recommendation">
            <div className="ai-teaching-recommendation-title">
              <div><span>AI 教學分析</span><h4>{course.ai_recommendation.overview}</h4></div>
              <small>{course.ai_recommendation.generated_at ? `產生於 ${formatDate(course.ai_recommendation.generated_at)}` : '已儲存'}</small>
            </div>
            {!!course.ai_recommendation.likely_causes?.length && (
              <div><strong>可能原因</strong><ul>{course.ai_recommendation.likely_causes.map((item, index) => <li key={index}>{item}</li>)}</ul></div>
            )}
            <div><strong>建議行動</strong><ol>{(course.ai_recommendation.teaching_actions || []).map((item, index) => <li key={index}>{item}</li>)}</ol></div>
            {!!course.ai_recommendation.target_classes?.length && <p><b>優先班級：</b>{course.ai_recommendation.target_classes.join('、')}</p>}
            <p><b>追蹤方式：</b>{course.ai_recommendation.follow_up_days || 7} 天後重新查看「{course.ai_recommendation.follow_up_metric || '完成率與答題正確率'}」。</p>
          </article>
        )}
        {visibleRecommendations.length ? (
          <div className="teaching-recommendation-list">
            {visibleRecommendations.map(recommendation => (
              <article className={`teaching-recommendation priority-${recommendation.priority}`} key={recommendation.id}>
                <div className="teaching-recommendation-heading">
                  <div className="teaching-recommendation-tags">
                    <span>{RECOMMENDATION_CATEGORY[recommendation.category] || '課程提醒'}</span>
                    <strong>{RECOMMENDATION_PRIORITY[recommendation.priority] || '建議'}</strong>
                  </div>
                  {recommendation.timestamp !== undefined && (
                    <span className="teaching-recommendation-time">{formatDuration(recommendation.timestamp)}</span>
                  )}
                </div>
                <h4>{recommendation.title}</h4>
                <p className="teaching-recommendation-evidence">{recommendation.evidence}</p>
                <p className="teaching-recommendation-action"><b>建議：</b>{recommendation.action}</p>
                <div className="teaching-recommendation-actions">
                  {recommendation.lecture_id && String(recommendation.lecture_id) !== lectureId && (
                    <button type="button" onClick={() => setLectureId(String(recommendation.lecture_id))}>查看小節分析</button>
                  )}
                  {recommendation.question_id && (
                    <Link to={`/teacher/questions?lecture=${recommendation.lecture_id}`}>前往審題</Link>
                  )}
                  {recommendation.id === 'class-completion' && (
                    <label className="teaching-recommendation-snooze">
                      <span>延後</span>
                      <select
                        aria-label={`延後重新計算 ${recommendation.title}`}
                        value={recommendationDays[recommendation.id] || 3}
                        onChange={event => setRecommendationDays(current => ({
                          ...current,
                          [recommendation.id]: Number(event.target.value),
                        }))}
                      >
                        {[1, 3, 7, 14, 30].map(days => (
                          <option key={days} value={days}>{days} 天</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => handleSnoozeRecommendation(recommendation)}
                        disabled={snoozingRecommendationId === recommendation.id}
                      >
                        {snoozingRecommendationId === recommendation.id ? '處理中...' : '套用'}
                      </button>
                    </label>
                  )}
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="teacher-empty compact">
            {course.summary.students < 5 ? '至少需要 5 位學生的資料才能產生可靠建議。' : '目前沒有達到提醒門檻的明顯問題。'}
          </div>
        )}
      </section>

      <section className="teacher-grid teacher-grid-wide">
        <section className="teacher-panel lecture-performance">
          <div className="panel-title">
            <div>
              <h3>小節學習表現</h3>
              <p>完成率、互動與作答狀況</p>
            </div>
          </div>
          <div className="lecture-analysis-list">
            {visibleLectures.map((lecture, index) => (
              <button
                type="button"
                className="lecture-analysis-row"
                key={lecture.id}
                onClick={() => setLectureId(String(lecture.id))}
              >
                <span className="analysis-index">{String(index + 1).padStart(2, '0')}</span>
                <span className="analysis-name">
                  <strong>{lecture.title}</strong>
                  <small>{lecture.students_started} 人開始 · {lecture.pause_count} 次暫停 · {lecture.seek_count} 次跳轉</small>
                </span>
                <span className="analysis-progress">
                  <span><b>{lecture.completion_rate}%</b> 完成</span>
                  <i><em style={{ width: `${lecture.completion_rate}%` }} /></i>
                </span>
                <span className="analysis-accuracy">{lecture.accuracy}%<small>正確率</small></span>
              </button>
            ))}
          </div>
        </section>
      </section>

      {selectedLecture && (
        <section className="teacher-grid">
          <HotspotTimeline
            key={`${selectedLecture.id}-pause`}
            timelineEnd={Math.max(30, ...[...(selectedLecture.pause_hotspots || []), ...(selectedLecture.seek_hotspots || [])].map(item => item.end))}
            title="暫停熱點"
            subtitle={`${selectedLecture.title}中，學生經常停下來思考的位置`}
            items={selectedLecture.pause_hotspots}
            type="pause"
          />
          <HotspotTimeline
            key={`${selectedLecture.id}-seek`}
            timelineEnd={Math.max(30, ...[...(selectedLecture.pause_hotspots || []), ...(selectedLecture.seek_hotspots || [])].map(item => item.end))}
            title="跳轉熱點"
            subtitle={`${selectedLecture.title}中，學生拖曳或重看的影片位置`}
            items={selectedLecture.seek_hotspots}
            type="seek"
          />
        </section>
      )}

      <section className="teacher-grid teacher-grid-students">
        <section className="teacher-panel">
          <div className="panel-title">
            <div>
              <h3>學生學習狀態</h3>
              <p>{selectedLecture ? `${selectedLecture.title}的小節進度與近期活動` : '依課程累積進度與近期活動整理'}</p>
            </div>
            <div className="student-panel-actions">
              <span className="table-count">{selectedStudentIds.length} / {filteredStudents.length} 已選</span>
              <button
                type="button"
                className="teacher-mail-button"
                onClick={handleOpenEmailPreview}
                disabled={!selectedStudentEmails.length || sendingEmails}
              >
                {sendingEmails ? '寄信中...' : '寄信給選取學生'}
              </button>
            </div>
          </div>
          <div className="student-filter-bar">
            <label className="student-search-field"><span>搜尋學生</span><input type="search" value={studentKeyword} onChange={event => setStudentKeyword(event.target.value)} placeholder="姓名、學號或信箱" /></label>
            <label><span>班級</span><select value={classFilter} onChange={event => setClassFilter(event.target.value)}><option value="all">全部班級</option>{classOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
            <label><span>學分</span><select value={creditFilter} onChange={event => setCreditFilter(event.target.value)}><option value="all">全部狀態</option><option value="earned">已取得學分</option><option value="not_earned">未取得學分</option></select></label>
            <label><span>學習狀態</span><select value={learningFilter} onChange={event => setLearningFilter(event.target.value)}><option value="all">全部狀態</option><option value="not_started">尚未開始</option><option value="in_progress">進行中</option><option value="completed">已完成</option><option value="needs_attention">需關注</option></select></label>
            <span className="student-filter-result">顯示 {filteredStudents.length} / {students.length} 人</span>
          </div>
          <div className="teacher-table-wrap">
            <table className="teacher-table">
              <thead><tr><th className="student-checkbox-col"><input
                type="checkbox"
                checked={allStudentsSelected}
                onChange={handleToggleAllStudents}
                aria-label="全選篩選結果"
              /></th>{STUDENT_SORT_COLUMNS.map(([key, label]) => (
                <SortableStudentHeader
                  key={key}
                  columnKey={key}
                  label={key === 'completed_lectures' && selectedLecture ? '小節完成' : label}
                  sort={studentSort}
                  onSort={handleStudentSort}
                />
              ))}</tr></thead>
              <tbody>
                {sortedStudents.map(student => (
                  <tr key={student.id}>
                    <td className="student-checkbox-col">
                      <input
                        type="checkbox"
                        checked={selectedStudentIds.includes(student.id)}
                        onChange={() => handleToggleStudent(student.id)}
                        aria-label={`選擇 ${student.name}`}
                      />
                    </td>
                    <td>{student.student_number || '尚未填寫'}</td>
                    <td><div className="student-cell"><span>{student.name.charAt(0)}</span><div><strong>{student.name}</strong><small>{student.email}</small></div></div></td>
                    <td>{student.classes?.length ? student.classes.map(item => item.name).join('、') : '未分班'}</td>
                    <td><b>{student.completed_lectures}</b> / {student.total_lectures}</td>
                    <td>{student.watched_minutes} 分鐘</td>
                    <td><span className={`accuracy-chip ${student.accuracy < 60 ? 'needs-help' : ''}`}>{student.accuracy}%</span></td>
                    <td>{formatMasteryRate(student.mastery_rate)}</td>
                    <td>{student.final_score == null ? '—' : `${Number(student.final_score)} 分`}</td>
                    <td><span className={`credit-status-chip ${student.course_passed ? 'earned' : ''}`}>{student.course_passed ? `已取得 ${student.credits_earned} 學分` : '未取得'}</span></td>
                    <td>{formatDate(student.last_active)}</td>
                  </tr>
                ))}
                {!filteredStudents.length && <tr><td className="student-filter-empty" colSpan={STUDENT_SORT_COLUMNS.length + 1}>沒有符合目前篩選條件的學生</td></tr>}
              </tbody>
            </table>
          </div>
        </section>

        <section className="teacher-panel question-panel">
          <div className="panel-title">
            <div>
              <h3>{showAllQuestions ? '所有題目錯誤率' : '需關注題目'}</h3>
              <p>{selectedLecture ? `${selectedLecture.title} · 依錯誤率由高至低` : '全部小節 · 依錯誤率由高至低'}</p>
            </div>
          </div>
          {visibleQuestions.length > 0 && (
            <button
              type="button"
              className="question-view-toggle"
              aria-expanded={showAllQuestions}
              aria-controls="question-error-results"
              onClick={() => setShowAllQuestions(value => !value)}
            >
              {showAllQuestions ? '收合，僅顯示需關注題目' : `顯示所有題目錯誤率（${visibleQuestions.length} 題）`}
            </button>
          )}
          <div id="question-error-results">
            {displayedQuestions.length ? (
              <div className="question-insight-list">
                {displayedQuestions.map((question, index) => (
                  <div className="question-insight" key={question.id}>
                    <span>{index + 1}</span>
                    <div><p>{question.text}</p><small>{question.attempts} 次作答</small></div>
                    <strong className={`question-error-rate ${question.has_attempts === false ? 'error-neutral' : 100 - question.accuracy >= 80 ? 'error-red' : 100 - question.accuracy >= 60 ? 'error-orange' : 100 - question.accuracy >= 40 ? 'error-yellow' : 'error-neutral'}`}>
                      <span>{question.has_attempts === false ? '作答狀態' : '錯誤率'}</span>{question.has_attempts === false ? '尚無作答' : `${100 - question.accuracy}%`}
                    </strong>
                  </div>
                ))}
              </div>
            ) : (
              <div className="teacher-empty compact">
                {visibleQuestions.length ? '目前所有題目的錯誤率皆為 0%，沒有需關注題目。' : selectedLecture ? '這個小節目前還沒有作答紀錄' : '目前還沒有作答紀錄'}
              </div>
            )}
          </div>
        </section>
      </section>
    </div>
  );
}
