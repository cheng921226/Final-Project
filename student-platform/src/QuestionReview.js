import { API_URL } from './api';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import CourseSearchBar from './CourseSearchBar';
import { managementFetch as fetch } from './managementDataCache';

const NEXT_KNOWLEDGE_POINT_LEAD_SECONDS = 1;
const END_OF_VIDEO_QUESTION_LEAD_SECONDS = 5;

const EMPTY_FORM = {
  id: null,
  question_type: 'original',
  lecture_id: '',
  knowledge_point_id: '',
  question_text: '',
  options_text: 'A. \nB. \nC. \nD. ',
  answer: 'A',
  explanation: '',
  source_timestamp: '',
};

function formatTime(seconds) {
  if (seconds === null || seconds === undefined || seconds === '') return '影片播完後';
  const value = Math.max(0, Number(seconds) || 0);
  const minutes = Math.floor(value / 60);
  const remainder = Math.floor(value % 60);
  return `${minutes}:${String(remainder).padStart(2, '0')}`;
}

function optionsToText(options) {
  if (!options) return '';
  if (Array.isArray(options)) return options.join('\n');
  if (typeof options === 'object') {
    return Object.entries(options).map(([key, value]) => `${key}. ${value}`).join('\n');
  }
  try {
    const parsed = JSON.parse(options);
    return optionsToText(parsed);
  } catch {
    return String(options);
  }
}

function normalizeNumber(value) {
  if (value === '' || value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? Math.max(0, Math.floor(number)) : null;
}

function optionLines(value) {
  return String(value || '')
    .split('\n')
    .map(option => option.trim())
    .filter(Boolean);
}

function answerChoices(value) {
  return optionLines(value).slice(0, 26).map((option, index) => ({
    value: String.fromCharCode(65 + index),
    option,
  }));
}

function renumberOptionPrefixes(value) {
  return String(value || '')
    .split('\n')
    .map((line, index) => {
      if (index >= 26 || !/^[A-Z][.、)]\s*/i.test(line)) return line;
      return line.replace(/^[A-Z][.、)]\s*/i, `${String.fromCharCode(65 + index)}. `);
    })
    .join('\n');
}

function toPayload(form) {
  return {
    lecture_id: Number(form.lecture_id),
    knowledge_point_id: form.knowledge_point_id ? Number(form.knowledge_point_id) : null,
    question_text: form.question_text.trim(),
    options_json: optionLines(form.options_text),
    answer: form.answer.trim().toUpperCase().slice(0, 1),
    explanation: form.explanation.trim() || null,
    source_timestamp: normalizeNumber(form.source_timestamp),
  };
}

function questionToForm(question) {
  return {
    id: question.id,
    question_type: question.question_type || 'original',
    lecture_id: String(question.lecture_id || ''),
    knowledge_point_id: question.knowledge_point_id ? String(question.knowledge_point_id) : '',
    question_text: question.question_text || '',
    options_text: optionsToText(question.options_json),
    answer: question.answer || 'A',
    explanation: question.explanation || '',
    source_timestamp: question.question_type === 'extension' ? '' : question.source_timestamp ?? '',
  };
}

function countPendingQuestions(lecture) {
  return (lecture.questions || []).filter(question => question.status === 'pending').length;
}

export default function QuestionReview() {
  const [params] = useSearchParams();
  const initialCourseId = params.get('course') || '';
  const initialLectureId = params.get('lecture') || '';
  return (
    <QuestionReviewView
      key={initialLectureId || `course:${initialCourseId}`}
      initialCourseId={initialCourseId}
      initialLectureId={initialLectureId}
    />
  );
}

function QuestionReviewView({ initialCourseId, initialLectureId }) {
  const token = localStorage.getItem('access_token');
  const [data, setData] = useState(null);
  const [courseId, setCourseId] = useState('');
  const [lectureId, setLectureId] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [questionActionError, setQuestionActionError] = useState(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [statusFilter, setStatusFilter] = useState('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [keyword, setKeyword] = useState('');
  const [courseSearch, setCourseSearch] = useState('');
  const questionTextRef = useRef(null);
  const editorBaseline = useRef(EMPTY_FORM);

  function focusEditor() {
    setTimeout(() => {
      questionTextRef.current?.focus();
    }, 0);
  }

  async function loadReviewData(preferredLectureId = lectureId) {
    if (!token) {
      setError('請先使用教師或校園平台端帳號登入。');
      setLoading(false);
      return;
    }

    setLoading(true);
    setError('');
    try {
      const res = await fetch(`${API_URL}/teacher/question-review`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(res.status === 403 ? '這個帳號沒有老師權限。' : body.detail || '無法取得審題資料。');
      }
      const result = await res.json();
      setData(result);

      const courses = result.courses || [];
      const nextCourse = courses.find(course => preferredLectureId
        && course.lectures?.some(lecture => String(lecture.id) === String(preferredLectureId)))
        || courses.find(course => String(course.id) === (courseId || initialCourseId));
      const nextCourseId = nextCourse?.id;
      const nextLectureId = preferredLectureId && nextCourse?.lectures?.some(lecture => String(lecture.id) === String(preferredLectureId))
        ? preferredLectureId
        : nextCourse?.lectures?.[0]?.id;

      setCourseId(nextCourseId ? String(nextCourseId) : '');
      setLectureId(nextLectureId ? String(nextLectureId) : '');
      setForm(prev => ({
        ...prev,
        lecture_id: nextLectureId ? String(nextLectureId) : '',
      }));
    } catch (err) {
      setError(err.message || '審題資料載入失敗');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadReviewData(initialLectureId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const course = useMemo(
    () => data?.courses?.find(item => String(item.id) === String(courseId)),
    [data, courseId]
  );

  const lecture = useMemo(
    () => course?.lectures?.find(item => String(item.id) === String(lectureId)),
    [course, lectureId]
  );

  const questions = lecture?.questions || [];
  const pendingQuestions = questions.filter(question => question.status === 'pending');
  const hasPendingOriginals = pendingQuestions.some(question => question.question_type !== 'extension');
  const questionsById = new Map(questions.map(question => [String(question.id), question]));
  const extensionCounts = new Map();
  for (const question of questions) {
    if (question.question_type === 'extension' && question.source_question_id != null) {
      const id = String(question.source_question_id);
      extensionCounts.set(id, (extensionCounts.get(id) || 0) + 1);
    }
  }
  const unpublishedQuestions = questions.filter(question => question.status === 'unpublished');
  const publishedQuestions = questions.filter(question => question.status === 'published');
  const search = keyword.trim().toLowerCase();
  const filteredQuestions = questions.filter(question =>
    (statusFilter === 'all' || question.status === statusFilter)
    && (typeFilter === 'all' || (question.question_type || 'original') === typeFilter)
    && (!search || [question.question_text, optionsToText(question.options_json), question.explanation]
      .some(text => text?.toLowerCase().includes(search)))
  );
  const lectures = course?.lectures || [];
  const lectureIndex = lectures.findIndex(item => String(item.id) === lectureId);
  const knowledgePoints = lecture?.knowledge_points || [];
  const availableAnswers = useMemo(() => answerChoices(form.options_text), [form.options_text]);

  function updateLectureQuestions(targetLectureId, updateQuestions) {
    setData(current => {
      if (!current) return current;
      return {
        ...current,
        courses: current.courses.map(course => ({
          ...course,
          lectures: (course.lectures || []).map(item => (
            String(item.id) === String(targetLectureId)
              ? { ...item, questions: updateQuestions(item.questions || []) }
              : item
          )),
        })),
      };
    });
  }

  function changeOptions(optionsText) {
    const nextAnswers = answerChoices(optionsText);
    const answerStillExists = nextAnswers.some(item => item.value === form.answer);
    setForm({
      ...form,
      options_text: optionsText,
      answer: answerStillExists ? form.answer : (nextAnswers[0]?.value || ''),
    });
  }

  function handleOptionsKeyDown(event) {
    const input = event.currentTarget;
    const { selectionStart, selectionEnd, value } = input;
    if (selectionStart === null || selectionEnd === null) return;

    if (event.key === 'Enter') {
      const lineIndex = value.slice(0, selectionStart).split('\n').length - 1;
      if (lineIndex >= 25) return;

      event.preventDefault();
      const marker = '__OPTION_CURSOR__';
      const nextPrefix = `${String.fromCharCode(66 + lineIndex)}. `;
      const withNewLine = `${value.slice(0, selectionStart)}\n${nextPrefix}${marker}${value.slice(selectionEnd)}`;
      const renumbered = renumberOptionPrefixes(withNewLine);
      const nextCursor = renumbered.indexOf(marker);
      const nextValue = renumbered.replace(marker, '');
      changeOptions(nextValue);
      window.requestAnimationFrame(() => {
        input.setSelectionRange(nextCursor, nextCursor);
      });
      return;
    }

    if (event.key === 'Backspace' && selectionStart === selectionEnd) {
      const lineStart = value.lastIndexOf('\n', selectionStart - 1) + 1;
      const beforeCursor = value.slice(lineStart, selectionStart);
      if (/^[A-Z][.、)]\s?$/i.test(beforeCursor)) {
        event.preventDefault();
        const nextValue = value.slice(0, lineStart) + value.slice(selectionStart);
        changeOptions(nextValue);
        window.requestAnimationFrame(() => {
          input.setSelectionRange(lineStart, lineStart);
        });
      }
    }
  }

  function changeLecture(nextLectureId) {
    if (!canLeaveEditor()) return false;
    setLectureId(nextLectureId);
    setStatusFilter('all');
    setTypeFilter('all');
    setKeyword('');
    setForm({ ...EMPTY_FORM, lecture_id: nextLectureId });
    setEditorOpen(false);
    setMessage('');
    setQuestionActionError(null);
    return true;
  }

  function canLeaveEditor() {
    const hasChanges = editorOpen && Object.keys(form).some(key => form[key] !== editorBaseline.current[key]);
    return !saving && (!hasChanges || window.confirm('題目有尚未儲存的修改，要捨棄嗎？'));
  }

  function startCreate() {
    if (!canLeaveEditor()) return;
    editorBaseline.current = { ...EMPTY_FORM, lecture_id: lectureId };
    setForm(editorBaseline.current);
    setEditorOpen(true);
    setMessage('');
    focusEditor();
  }

  function startEdit(question) {
    if (editorOpen && form.id === question.id) {
      focusEditor();
      return;
    }
    if (!canLeaveEditor()) return;
    editorBaseline.current = questionToForm(question);
    setForm(editorBaseline.current);
    setEditorOpen(true);
    setMessage('');
    focusEditor();
  }

  function changeKnowledgePoint(nextKnowledgePointId) {
    const pointIndex = knowledgePoints.findIndex(
      item => String(item.id) === String(nextKnowledgePointId)
    );
    const point = pointIndex >= 0 ? knowledgePoints[pointIndex] : null;
    const nextPoint = pointIndex >= 0 ? knowledgePoints[pointIndex + 1] : null;
    const pointStart = normalizeNumber(point?.start_time);
    const nextPointStart = normalizeNumber(nextPoint?.start_time);
    const explicitEndTimestamp = normalizeNumber(point?.end_time);
    const isLastKnowledgePoint = Boolean(point) && pointIndex === knowledgePoints.length - 1;
    const videoDuration = normalizeNumber(lecture?.duration_seconds);
    const fallbackTimestamp = !point
      ? null
      : isLastKnowledgePoint
        ? (videoDuration !== null
          ? videoDuration - END_OF_VIDEO_QUESTION_LEAD_SECONDS
          : null)
        : (nextPointStart !== null
          ? nextPointStart - NEXT_KNOWLEDGE_POINT_LEAD_SECONDS
          : null);
    const calculatedTimestamp = explicitEndTimestamp ?? fallbackTimestamp;
    const endTimestamp = calculatedTimestamp === null
      ? null
      : Math.max(pointStart ?? 0, calculatedTimestamp);
    setForm(current => ({
      ...current,
      knowledge_point_id: nextKnowledgePointId,
      ...(!current.id ? { source_timestamp: endTimestamp ?? '' } : {}),
    }));
  }

  async function saveQuestion(event) {
    event.preventDefault();
    if (!form.lecture_id || saving) return;

    const payload = toPayload(form);
    if (!payload.question_text) {
      setMessage('題目內容不可空白。');
      return;
    }
    if (payload.options_json.length < 2) {
      setMessage('至少要有兩個選項，每行代表一個選項。');
      return;
    }
    if (payload.options_json.length > 26) {
      setMessage('選項最多 26 個。');
      return;
    }
    if (!availableAnswers.some(item => item.value === payload.answer)) {
      setMessage('請設定正確答案。');
      return;
    }

    setSaving(true);
    setMessage('');
    try {
      const url = form.id
        ? `${API_URL}/teacher/questions/${form.id}`
        : `${API_URL}/teacher/questions`;
      const res = await fetch(url, {
        method: form.id ? 'PATCH' : 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.detail || '儲存題目失敗');
      }
      const savedQuestion = await res.json();
      updateLectureQuestions(payload.lecture_id, currentQuestions => {
        const nextQuestions = form.id
          ? currentQuestions.map(question => (
            String(question.id) === String(form.id) ? savedQuestion : question
          ))
          : [...currentQuestions, savedQuestion];
        return nextQuestions.sort((left, right) => (
          (Number(left.source_timestamp) || 0) - (Number(right.source_timestamp) || 0)
        ));
      });
      setMessage(form.id ? '題目已更新。' : '題目已新增為未發布。');
      setForm({ ...EMPTY_FORM, lecture_id: String(payload.lecture_id) });
      setEditorOpen(false);
    } catch (err) {
      setMessage(err.message || '儲存題目失敗');
    } finally {
      setSaving(false);
    }
  }

  async function deleteQuestion(question) {
    const linkedCount = extensionCounts.get(String(question.id)) || 0;
    const linked = linkedCount ? `，以及它的 ${linkedCount} 道延伸題` : '';
    const confirmed = window.confirm(`確定刪除這題${linked}嗎？歷史作答會保留。\n\n${question.question_text}`);
    if (!confirmed) return;

    setSaving(true);
    setMessage('');
    try {
      const res = await fetch(`${API_URL}/teacher/questions/${question.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.detail || '刪除題目失敗');
      }
      setMessage('題目已刪除，歷史作答仍然保留。');
      updateLectureQuestions(lectureId, currentQuestions => (
        currentQuestions.filter(item => String(item.id) !== String(question.id)
          && String(item.source_question_id) !== String(question.id))
      ));
      if (form.id === question.id
        || String(questionsById.get(String(form.id))?.source_question_id) === String(question.id)) {
        setForm({ ...EMPTY_FORM, lecture_id: lectureId });
        setEditorOpen(false);
      }
    } catch (err) {
      setMessage(err.message || '刪除題目失敗');
    } finally {
      setSaving(false);
    }
  }

  async function changePublicationStatus(question, action) {
    if (saving) return;
    const isPublishing = action === 'publish';
    const actionLabel = isPublishing ? '發布' : '取消發布';
    const linkedCount = extensionCounts.get(String(question.id)) || 0;
    if (isPublishing && linkedCount && !window.confirm(
      `確定發布這道原題和 ${linkedCount} 道延伸題嗎？\n\n${question.question_text}`
    )) return;
    if (!isPublishing && !window.confirm(`確定將這題${linkedCount ? '和對應的延伸題' : ''}改為未發布嗎？學生將不會看到這題${linkedCount ? '和對應的延伸題' : ''}。\n\n${question.question_text}`)) return;

    setSaving(true);
    setMessage('');
    setQuestionActionError(null);
    try {
      const res = await fetch(`${API_URL}/teacher/questions/${question.id}/${action}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        const error = new Error(
          res.status === 403
            ? '你沒有權限變更這門課的題目。請由課程建立者或授課教師操作。'
            : body.detail || `${actionLabel}題目失敗`
        );
        throw error;
      }
      setMessage(isPublishing ? '題目已發布，學生現在可以看到。' : '題目已設為未發布，仍保留在題目列表。');
      updateLectureQuestions(lectureId, currentQuestions => currentQuestions.map(item => (
        (String(item.id) === String(question.id) || String(item.source_question_id) === String(question.id))
          ? { ...item, status: isPublishing ? 'published' : 'unpublished' }
          : item
      )));
    } catch (err) {
      const errorMessage = err.message || `${actionLabel}題目失敗`;
      setMessage(`${actionLabel}失敗：${errorMessage}`);
      setQuestionActionError({ questionId: question.id, message: errorMessage });
    } finally {
      setSaving(false);
    }
  }

  async function publishPendingBatch() {
    if (!lectureId || !hasPendingOriginals || !canLeaveEditor()) return;
    if (!window.confirm('確定發布最新一批待審核題目嗎？這會一併發布同批待審核的延伸題，並取代這個小節原本的 AI 題目。')) return;

    setSaving(true);
    setMessage('');
    try {
      const res = await fetch(`${API_URL}/teacher/lectures/${lectureId}/questions/publish-pending`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.detail || '發布題目失敗');
      setMessage(`已發布 ${body.published_count} 題，學生現在可以看到新版題目。`);
      setEditorOpen(false);
      await loadReviewData(lectureId);
    } catch (err) {
      setMessage(err.message || '發布題目失敗');
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return <div className="teacher-state"><div className="teacher-loader" /><p>正在載入審題資料...</p></div>;
  }

  if (error) {
    return (
      <div className="teacher-state">
        <span className="teacher-state-icon">!</span>
        <h1>無法開啟審題頁</h1>
        <p>{error}</p>
        <Link to="/login" className="primary-link">前往登入</Link>
      </div>
    );
  }

  if (!data?.courses?.length) {
    return (
      <div className="teacher-state">
        <span className="teacher-state-icon">＋</span>
        <h1>尚無可審題課程</h1>
        <p>請先將課程的 teacher_id 指定給目前老師帳號。</p>
      </div>
    );
  }

  if (!course) {
    const matchingCourses = data.courses
      .map((item, index) => ({
        item,
        theme: index % 4,
        title: item.title || item.course_name || `課程 ${item.id}`,
      }))
      .filter(({ title }) => title.toLocaleLowerCase('zh-TW').includes(courseSearch));

    return (
      <div className="teacher-page question-review-page">
        <header className="teacher-hero">
          <h1>審題中心</h1>
          <CourseSearchBar
            value={keyword}
            onChange={setKeyword}
            onSearch={setCourseSearch}
            placeholder="搜尋課程名稱"
          />
        </header>
        {(initialCourseId || initialLectureId) && (
          <p role="status">找不到指定的課程或小節，請從下方選擇課程。</p>
        )}
        {matchingCourses.length === 0 && (
          <div className="teacher-empty" role="status">找不到符合的課程。</div>
        )}
        <div className="course-grid">
          {matchingCourses.map(({ item, title, theme }) => {
            const courseLectures = item.lectures || [];
            const pendingCount = courseLectures.reduce((count, lecture) =>
              count + countPendingQuestions(lecture),
              0);
            return (
              <Link
                key={item.id}
                className={`course-link course-card course-management-tile cover-theme-${theme}`}
                to={`/teacher/questions?course=${encodeURIComponent(item.id)}`}
                aria-labelledby={`review-course-${item.id}`}
              >
                <div className="course-cover" aria-hidden="true">
                  <div className="cover-art"><i /><i /><i /><i /></div>
                </div>
                <div className="course-card-body">
                  <h2 id={`review-course-${item.id}`}>{title}</h2>
                  <p className="course-meta">{courseLectures.length} 個小節</p>
                  <div className="course-card-footer">
                    <span className="course-status-badge status-draft">待審核 {pendingCount} 題</span>
                    <span className="course-enter">進入審題 <span aria-hidden="true">→</span></span>
                  </div>
                </div>
              </Link>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="teacher-page question-review-page">
      <header className="teacher-hero">
        <div>
          <Link className="course-management-back" to="/teacher/questions" onClick={event => {
            if (!canLeaveEditor()) event.preventDefault();
          }}>← 返回課程圖卡</Link>
          <h1>{course.title || course.course_name || '審題中心'}</h1>
        </div>
        <div className="teacher-filters">
          <label>
            <span>小節</span>
            <select value={lectureId} disabled={saving || !lectures.length} onChange={event => changeLecture(event.target.value)}>
              {lectures.map(item => {
                const title = item.title || item.course_name || `小節 ${item.id}`;
                const pending = countPendingQuestions(item);
                return (
                  <option key={item.id} value={item.id}>
                    {pending ? `${title}（待審核 ${pending} 題）` : title}
                  </option>
                );
              })}
            </select>
          </label>
        </div>
      </header>

      {message && <p className="question-review-message" role="status">{message}</p>}

      <section className={`question-review-grid${editorOpen ? ' is-editing' : ''}`}>
        <article className="teacher-panel">
          <div className="panel-title">
            <div>
              <h2>{lecture?.title || '小節題目'}</h2>
              <div className="question-review-status-filters" role="group" aria-label="依題目狀態篩選">
                <button type="button" className={statusFilter === 'all' ? 'active' : ''} aria-pressed={statusFilter === 'all'} onClick={() => setStatusFilter('all')}>
                  全部 {questions.length}
                </button>
                <button type="button" className={`pending ${statusFilter === 'pending' ? 'active' : ''}`} aria-pressed={statusFilter === 'pending'} onClick={() => setStatusFilter('pending')}>
                  待審核 {pendingQuestions.length}
                </button>
                <button type="button" className={`unpublished ${statusFilter === 'unpublished' ? 'active' : ''}`} aria-pressed={statusFilter === 'unpublished'} onClick={() => setStatusFilter('unpublished')}>
                  未發布 {unpublishedQuestions.length}
                </button>
                <button type="button" className={`published ${statusFilter === 'published' ? 'active' : ''}`} aria-pressed={statusFilter === 'published'} onClick={() => setStatusFilter('published')}>
                  已發布 {publishedQuestions.length}
                </button>
              </div>
            </div>
            <div className="question-review-toolbar">
              {hasPendingOriginals && <button type="button" className="question-save-button" onClick={publishPendingBatch} disabled={saving}>發布最新一批</button>}
              <button type="button" className="question-secondary-button" onClick={startCreate} disabled={saving || !lectureId}>新增題目</button>
            </div>
          </div>

          <div className="question-review-navigation">
            <input
              type="search"
              aria-label="搜尋題目"
              placeholder="搜尋題目、選項或解析"
              value={keyword}
              onChange={event => setKeyword(event.target.value)}
            />
            <select aria-label="題目類型" value={typeFilter} onChange={event => setTypeFilter(event.target.value)}>
              <option value="all">全部題型</option>
              <option value="original">原題</option>
              <option value="extension">延伸題</option>
            </select>
            <div className="question-review-toolbar" role="group" aria-label="切換小節">
              <button type="button" className="question-secondary-button compact" disabled={saving || lectureIndex < 1} onClick={() => changeLecture(String(lectures[lectureIndex - 1].id))}>上一小節</button>
              <button type="button" className="question-secondary-button compact" disabled={saving || lectureIndex < 0 || lectureIndex >= lectures.length - 1} onClick={() => changeLecture(String(lectures[lectureIndex + 1].id))}>下一小節</button>
            </div>
          </div>

          {questions.length ? (
            <div className="question-review-list">
              {filteredQuestions.length ? filteredQuestions.map(question => {
                const isExtension = question.question_type === 'extension';
                const original = questionsById.get(String(question.source_question_id));
                const extensionCount = extensionCounts.get(String(question.id)) || 0;
                return (
                  <div key={question.id} className={`question-review-item ${form.id === question.id ? 'active' : ''}`}>
                    <div className="question-review-content">
                      <small>
                        <span className={`question-review-status ${question.status}`}>
                          {question.status === 'pending' ? '待審核' : question.status === 'unpublished' ? '未發布' : '已發布'}
                        </span>
                        <span className={`question-review-type${isExtension ? ' is-extension' : ''}`}>{isExtension ? '延伸題' : '原題'}</span>
                        {isExtension ? '補充練習' : formatTime(question.source_timestamp)} · 答案 {question.answer || '未設定'}
                      </small>
                      <strong>{question.question_text}</strong>
                      {isExtension && (
                        <p className="question-review-relation">
                          {original ? `對應原題：${original.question_text}`
                            : question.source_question_id ? `對應原題 #${question.source_question_id}` : '尚未連結原題'}
                        </p>
                      )}
                      {extensionCount > 0 && <p className="question-review-relation">搭配 {extensionCount} 道延伸題</p>}
                      <ul className="question-review-options" aria-label="作答選項">
                        {answerChoices(optionsToText(question.options_json)).map(({ value, option }) => (
                          <li key={value} className={value === question.answer?.toUpperCase() ? 'is-correct' : undefined}>
                            {value}. {option.replace(/^[A-Z][.、)]\s*/i, '')}
                            {value === question.answer?.toUpperCase() && <b>正確答案</b>}
                          </li>
                        ))}
                      </ul>
                      <p className="question-review-explanation">{question.explanation || '尚未填寫解析'}</p>
                      {question.grounding && (
                        <div className="question-review-explanation">
                          <p>教材比對：{{ supported: '有教材支持', insufficient: '證據不足', conflict: '可能與教材矛盾', unverified: '尚未完成比對' }[question.grounding.status] || '尚未完成比對'}</p>
                          <p>{question.grounding.reason}</p>
                          {(question.grounding.evidence || []).map((item, index) => (
                            <p key={index}>{item.start_time != null ? `[${formatTime(item.start_time)}] ` : ''}{item.text}</p>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="question-review-actions">
                      <button type="button" className="question-secondary-button compact" disabled={saving} onClick={() => startEdit(question)}>
                        修改
                      </button>
                      {!isExtension && (question.status === 'published'
                        ? <button type="button" className="question-secondary-button compact" onClick={() => changePublicationStatus(question, 'unpublish')} disabled={saving}>取消發布</button>
                        : <button type="button" className="question-save-button compact" onClick={() => changePublicationStatus(question, 'publish')} disabled={saving}>{question.status === 'pending' ? '核准並發布' : '發布'}</button>)}
                      {!isExtension && question.status === 'pending' && <button type="button" className="question-secondary-button compact" onClick={() => changePublicationStatus(question, 'unpublish')} disabled={saving}>設為未發布</button>}
                      <button type="button" className="question-delete-button" onClick={() => deleteQuestion(question)} disabled={saving}>刪除</button>
                    </div>
                    {String(questionActionError?.questionId) === String(question.id) && (
                      <p className="question-review-action-error" role="alert">
                        {questionActionError.message}
                      </p>
                    )}
                  </div>
                );
              }) : <div className="teacher-empty compact">{search ? '找不到符合搜尋條件的題目。' : '找不到符合篩選條件的題目。'}</div>}
            </div>
          ) : (
            <div className="teacher-empty compact">這個小節目前沒有題目。</div>
          )}
        </article>

        {editorOpen && (
          <form className="teacher-panel question-editor" onSubmit={saveQuestion}>
            <div className="panel-title">
              <div>
                <h3>{form.question_type === 'extension' ? '修改延伸題' : form.id ? '修改題目' : '新增題目'}</h3>
                <p>{form.question_type === 'extension'
                  ? '延伸題供補充練習使用，隨原題發布。'
                  : '出題時間留空會列為片尾練習。觀看達 80% 後也可從待作答開啟。'}</p>
              </div>
            </div>

            <label className="review-field">
              <span>題目內容</span>
              <textarea
                ref={questionTextRef}
                value={form.question_text}
                onChange={event => setForm({ ...form, question_text: event.target.value })}
                placeholder="輸入題目..."
                rows={4}
              />
            </label>

            <label className="review-field">
              <span>選項，每行一個</span>
              <textarea
                value={form.options_text}
                onChange={event => changeOptions(renumberOptionPrefixes(event.target.value))}
                onKeyDown={handleOptionsKeyDown}
                rows={5}
              />
            </label>

            <div className="question-form-row">
              <label className="review-field">
                <span>正確答案</span>
                <select value={form.answer} disabled={!availableAnswers.length} onChange={event => setForm({ ...form, answer: event.target.value })}>
                  {!availableAnswers.length && <option value="">請先輸入選項</option>}
                  {availableAnswers.map(({ value, option }) => (
                    <option key={value} value={value}>{value}：{option.replace(/^[A-Z][.、)]\s*/i, '') || option}</option>
                  ))}
                </select>
              </label>
              {form.question_type !== 'extension' && <label className="review-field">
                <span>出題時間（秒）</span>
                <input
                  type="number"
                  min="0"
                  value={form.source_timestamp}
                  onChange={event => setForm({ ...form, source_timestamp: event.target.value })}
                  placeholder="例如 80"
                />
              </label>}
            </div>

            <label className="review-field">
              <span>對應知識點</span>
              <select
                value={form.knowledge_point_id}
                onChange={event => changeKnowledgePoint(event.target.value)}
              >
                <option value="">不指定</option>
                {knowledgePoints.map(point => (
                  <option key={point.id} value={point.id}>
                    {point.title || `知識點 ${point.id}`}
                  </option>
                ))}
              </select>
            </label>

            <label className="review-field">
              <span>解析</span>
              <textarea
                value={form.explanation}
                onChange={event => setForm({ ...form, explanation: event.target.value })}
                placeholder="輸入答案解析..."
                rows={4}
              />
            </label>

            <div className="question-editor-actions">
              <button type="button" className="question-secondary-button" disabled={saving} onClick={() => {
                if (canLeaveEditor()) setEditorOpen(false);
              }}>
                取消
              </button>
              <button type="submit" className="question-save-button" disabled={saving || !lectureId}>
                {saving ? '儲存中...' : form.id ? '儲存修改' : '新增題目'}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
