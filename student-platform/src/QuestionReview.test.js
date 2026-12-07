import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import QuestionReview from './QuestionReview';

function renderReview(path = '/teacher/questions?course=10') {
  return render(<MemoryRouter initialEntries={[path]}><QuestionReview /></MemoryRouter>);
}

const reviewData = {
  teacher: { id: 1, role: 'teacher' },
  courses: [{
    id: 10,
    title: '資料結構',
    lectures: [{
      id: 7,
      title: '堆疊',
      knowledge_points: [],
      questions: [{
        id: 5,
        lecture_id: 7,
        question_text: '堆疊使用哪一種順序？',
        options_json: ['A. FIFO', 'B. LIFO'],
        answer: 'B',
        explanation: '後進先出',
        source_timestamp: 30,
        status: 'pending',
        generation_batch_id: 'batch-1',
      }],
    }],
  }],
};

afterEach(() => {
  localStorage.removeItem('access_token');
  window.history.replaceState({}, '', '/');
  jest.restoreAllMocks();
});

test('opens the course and lecture provided by the course-management link', async () => {
  localStorage.setItem('access_token', 'teacher-token');
  global.fetch = jest.fn().mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      ...reviewData,
      courses: [
        reviewData.courses[0],
        {
          id: 20,
          title: '演算法',
          lectures: [{
            id: 21,
            title: '排序演算法',
            knowledge_points: [],
            questions: [{
              ...reviewData.courses[0].lectures[0].questions[0],
              id: 22,
              lecture_id: 21,
              question_text: '快速排序的核心操作是什麼？',
            }],
          }],
        },
      ],
    }),
  });

  renderReview('/teacher/questions?lecture=21');

  expect(await screen.findByText('快速排序的核心操作是什麼？')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: '演算法' })).toBeInTheDocument();
  expect(screen.getByRole('combobox', { name: '小節' })).toHaveValue('21');
});

test('opens the selected review course from its card and returns to the catalog', async () => {
  localStorage.setItem('access_token', 'teacher-token');
  global.fetch = jest.fn().mockResolvedValue({ ok: true, json: async () => reviewData });
  renderReview('/teacher/questions');

  await screen.findByRole('link', { name: '資料結構' });
  const search = screen.getByRole('searchbox', { name: '搜尋課程' });
  fireEvent.change(search, { target: { value: '其他課程' } });
  fireEvent.click(screen.getByRole('button', { name: '搜尋' }));
  expect(screen.queryByRole('link', { name: '資料結構' })).not.toBeInTheDocument();
  expect(screen.getByText('找不到符合的課程。')).toBeInTheDocument();
  fireEvent.change(search, { target: { value: ' 結構 ' } });
  fireEvent.click(screen.getByRole('button', { name: '搜尋' }));
  expect(screen.getByRole('link', { name: '資料結構' })).toBeInTheDocument();
  expect(screen.getByText('待審核 1 題')).toBeInTheDocument();
  expect(screen.queryByRole('combobox', { name: '小節' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('link', { name: '資料結構' }));
  expect(await screen.findByRole('combobox', { name: '小節' })).toHaveValue('7');
  expect(screen.getByText('堆疊使用哪一種順序？')).toBeInTheDocument();

  fireEvent.click(screen.getByRole('link', { name: '← 返回課程圖卡' }));
  expect(await screen.findByRole('link', { name: '資料結構' })).toBeInTheDocument();
});

test('shows pending AI questions and publishes the latest batch', async () => {
  localStorage.setItem('access_token', 'teacher-token');
  global.fetch = jest.fn()
    .mockResolvedValueOnce({ ok: true, json: async () => reviewData })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ published_count: 1 }) })
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ...reviewData,
        courses: [{
          ...reviewData.courses[0],
          lectures: [{
            ...reviewData.courses[0].lectures[0],
            questions: [{ ...reviewData.courses[0].lectures[0].questions[0], status: 'published' }],
          }],
        }],
      }),
    });
  jest.spyOn(window, 'confirm').mockReturnValue(true);

  renderReview();

  expect(await screen.findByText('待審核')).toBeInTheDocument();
  expect(screen.getByRole('option', { name: '堆疊（待審核 1 題）' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '發布最新一批' }));

  expect(window.confirm).toHaveBeenCalled();
  expect(global.fetch).toHaveBeenCalledWith(
    'https://final-project-hc7h.onrender.com/teacher/lectures/7/questions/publish-pending',
    expect.objectContaining({ method: 'POST' })
  );
  expect(await screen.findByText('已發布 1 題，學生現在可以看到新版題目。')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '取消發布' })).toBeInTheDocument();
  expect(screen.getByRole('option', { name: '堆疊' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: '發布最新一批' })).not.toBeInTheDocument();
});

test('builds correct-answer choices from non-empty option lines', async () => {
  localStorage.setItem('access_token', 'teacher-token');
  global.fetch = jest.fn().mockResolvedValueOnce({ ok: true, json: async () => reviewData });

  renderReview();
  await screen.findByText('堆疊使用哪一種順序？');
  fireEvent.click(screen.getByRole('button', { name: '新增題目' }));

  const options = screen.getByLabelText('選項，每行一個');
  const answer = screen.getByLabelText('正確答案');
  fireEvent.change(options, { target: { value: '第一個\n第二個\n\n第三個' } });

  expect(Array.from(answer.options).map(option => option.value)).toEqual(['A', 'B', 'C']);
  fireEvent.change(answer, { target: { value: 'C' } });
  fireEvent.change(options, { target: { value: '第一個\n第二個' } });
  expect(answer.value).toBe('A');
  expect(Array.from(answer.options).map(option => option.value)).toEqual(['A', 'B']);
});

test('uses the selected knowledge point end time when it is available', async () => {
  localStorage.setItem('access_token', 'teacher-token');
  global.fetch = jest.fn().mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      ...reviewData,
      courses: [{
        ...reviewData.courses[0],
        lectures: [{
          ...reviewData.courses[0].lectures[0],
          knowledge_points: [
            {
              id: 11,
              lecture_id: 7,
              title: '堆疊操作',
              start_time: 30,
              end_time: 80,
            },
            {
              id: 12,
              lecture_id: 7,
              title: '佇列操作',
              start_time: 100,
              end_time: 150,
            },
          ],
        }],
      }],
    }),
  });

  renderReview();
  await screen.findByText('堆疊使用哪一種順序？');
  fireEvent.click(screen.getByRole('button', { name: '新增題目' }));
  fireEvent.change(screen.getByLabelText('對應知識點'), { target: { value: '11' } });

  expect(screen.getByLabelText('出題時間（秒）')).toHaveValue(80);
});

test('uses one second before the next knowledge point when the selected point has no end time', async () => {
  localStorage.setItem('access_token', 'teacher-token');
  global.fetch = jest.fn().mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      ...reviewData,
      courses: [{
        ...reviewData.courses[0],
        lectures: [{
          ...reviewData.courses[0].lectures[0],
          knowledge_points: [
            { id: 11, lecture_id: 7, title: '堆疊操作', start_time: 30, end_time: null },
            { id: 12, lecture_id: 7, title: '佇列操作', start_time: 100, end_time: 150 },
          ],
        }],
      }],
    }),
  });

  renderReview();
  await screen.findByText('堆疊使用哪一種順序？');
  fireEvent.click(screen.getByRole('button', { name: '新增題目' }));
  fireEvent.change(screen.getByLabelText('對應知識點'), { target: { value: '11' } });

  expect(screen.getByLabelText('出題時間（秒）')).toHaveValue(99);
});

test('places a new question five seconds before the video ends for the last open-ended knowledge point', async () => {
  localStorage.setItem('access_token', 'teacher-token');
  global.fetch = jest.fn().mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      ...reviewData,
      courses: [{
        ...reviewData.courses[0],
        lectures: [{
          ...reviewData.courses[0].lectures[0],
          duration_seconds: 120,
          knowledge_points: [
            { id: 11, lecture_id: 7, title: '基礎概念', start_time: 0, end_time: 60 },
            { id: 12, lecture_id: 7, title: '最後總結', start_time: 60, end_time: null },
          ],
        }],
      }],
    }),
  });

  renderReview();
  await screen.findByText('堆疊使用哪一種順序？');
  fireEvent.click(screen.getByRole('button', { name: '新增題目' }));
  fireEvent.change(screen.getByLabelText('對應知識點'), { target: { value: '12' } });

  expect(screen.getByLabelText('出題時間（秒）')).toHaveValue(115);
});

test('continues option letters on Enter and removes an empty prefix on Backspace', async () => {
  localStorage.setItem('access_token', 'teacher-token');
  global.fetch = jest.fn().mockResolvedValueOnce({ ok: true, json: async () => reviewData });

  renderReview();
  await screen.findByText('堆疊使用哪一種順序？');
  fireEvent.click(screen.getByRole('button', { name: '修改' }));

  const options = screen.getByLabelText('選項，每行一個');
  const firstLineEnd = options.value.indexOf('\n');
  options.setSelectionRange(firstLineEnd, firstLineEnd);
  fireEvent.keyDown(options, { key: 'Enter' });

  expect(options).toHaveValue('A. FIFO\nB. \nC. LIFO');

  const emptyPrefixEnd = 'A. FIFO\nB. '.length;
  options.setSelectionRange(emptyPrefixEnd, emptyPrefixEnd);
  fireEvent.keyDown(options, { key: 'Backspace' });

  expect(options).toHaveValue('A. FIFO\n\nC. LIFO');

  fireEvent.change(options, { target: { value: 'A. FIFO\nC. LIFO' } });
  expect(options).toHaveValue('A. FIFO\nB. LIFO');
});

test('keeps pending, unpublished, and published questions visible', async () => {
  localStorage.setItem('access_token', 'teacher-token');
  const questions = [
    { ...reviewData.courses[0].lectures[0].questions[0], id: 1, question_text: '待審題目', status: 'pending' },
    { ...reviewData.courses[0].lectures[0].questions[0], id: 2, question_text: '未發布題目', status: 'unpublished' },
    { ...reviewData.courses[0].lectures[0].questions[0], id: 3, question_text: '已發布題目', status: 'published' },
  ];
  global.fetch = jest.fn().mockResolvedValueOnce({
    ok: true,
    json: async () => ({
      ...reviewData,
      courses: [{
        ...reviewData.courses[0],
        lectures: [{ ...reviewData.courses[0].lectures[0], questions }],
      }],
    }),
  });

  renderReview();

  expect(await screen.findByText('待審題目')).toBeInTheDocument();
  expect(screen.getByText('未發布題目')).toBeInTheDocument();
  expect(screen.getByText('已發布題目')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '待審核 1' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '未發布 1' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '已發布 1' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '待審核 1' }));
  expect(screen.queryByText('已發布題目')).not.toBeInTheDocument();
  expect(screen.getByText('正確答案')).toBeInTheDocument();
  fireEvent.change(screen.getByRole('searchbox', { name: '搜尋題目' }), { target: { value: 'LIFO' } });
  expect(screen.getByText('待審題目')).toBeInTheDocument();
  fireEvent.change(screen.getByRole('searchbox', { name: '搜尋題目' }), { target: { value: '無符合題目' } });
  expect(screen.getByText('找不到符合搜尋條件的題目。')).toBeInTheDocument();
});

test('unpublishes a published question and updates the review list', async () => {
  localStorage.setItem('access_token', 'teacher-token');
  const publishedQuestion = {
    ...reviewData.courses[0].lectures[0].questions[0],
    status: 'published',
  };
  global.fetch = jest.fn()
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ...reviewData,
        courses: [{
          ...reviewData.courses[0],
          lectures: [{
            ...reviewData.courses[0].lectures[0],
            questions: [publishedQuestion],
          }],
        }],
      }),
    })
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({ message: 'unpublished', question_id: 5 }),
    });
  jest.spyOn(window, 'confirm').mockReturnValue(true);

  renderReview();

  fireEvent.click(await screen.findByRole('button', { name: '取消發布' }));

  expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('學生將不會看到這題'));
  expect(global.fetch).toHaveBeenLastCalledWith(
    'https://final-project-hc7h.onrender.com/teacher/questions/5/unpublish',
    expect.objectContaining({ method: 'POST' })
  );
  expect(await screen.findByText('題目已設為未發布，仍保留在題目列表。')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '未發布 1' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '已發布 0' })).toBeInTheDocument();
});

test('shows a clear inline message when unpublishing is forbidden', async () => {
  localStorage.setItem('access_token', 'campus-token');
  const publishedQuestion = {
    ...reviewData.courses[0].lectures[0].questions[0],
    status: 'published',
  };
  global.fetch = jest.fn()
    .mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ...reviewData,
        courses: [{
          ...reviewData.courses[0],
          lectures: [{
            ...reviewData.courses[0].lectures[0],
            questions: [publishedQuestion],
          }],
        }],
      }),
    })
    .mockResolvedValueOnce({
      ok: false,
      status: 403,
      json: async () => ({ detail: '沒有權限管理這門課的題目' }),
    });
  jest.spyOn(window, 'confirm').mockReturnValue(true);

  renderReview();

  fireEvent.click(await screen.findByRole('button', { name: '取消發布' }));

  expect(await screen.findByRole('alert')).toHaveTextContent(
    '你沒有權限變更這門課的題目。請由課程建立者或授課教師操作。'
  );
  expect(screen.getByRole('button', { name: '已發布 1' })).toBeInTheDocument();
});


test('labels linked extensions, filters by type and reflects the original publication on both rows', async () => {
  localStorage.setItem('access_token', 'teacher-token');
  const course = reviewData.courses[0];
  const lecture = course.lectures[0];
  const original = { ...lecture.questions[0], question_type: 'original' };
  const extension = {
    ...original, id: 6, question_type: 'extension', source_question_id: original.id,
    question_text: '什麼情況適合用堆疊？', source_timestamp: null,
  };
  global.fetch = jest.fn()
    .mockResolvedValueOnce({
      ok: true, json: async () => ({
        ...reviewData,
        courses: [{ ...course, lectures: [{ ...lecture, questions: [original, extension] }] }],
      })
    })
    .mockResolvedValueOnce({ ok: true, json: async () => ({ ...original, status: 'published' }) });
  const confirm = jest.spyOn(window, 'confirm').mockReturnValue(true);
  renderReview();

  expect(await screen.findByText('對應原題：堆疊使用哪一種順序？')).toBeInTheDocument();
  const extensionCard = screen.getByText(extension.question_text).closest('.question-review-item');
  expect(within(extensionCard).getByText('延伸題')).toBeInTheDocument();
  expect(within(extensionCard).queryByRole('button', { name: '核准並發布' })).not.toBeInTheDocument();
  expect(screen.getByText('搭配 1 道延伸題')).toBeInTheDocument();

  fireEvent.change(screen.getByRole('combobox', { name: '題目類型' }), { target: { value: 'extension' } });
  expect(screen.queryByText(original.question_text)).not.toBeInTheDocument();
  expect(screen.getByText(extension.question_text)).toBeInTheDocument();
  fireEvent.click(within(extensionCard).getByRole('button', { name: '修改' }));
  expect(screen.getByRole('heading', { name: '修改延伸題' })).toBeInTheDocument();
  expect(screen.queryByLabelText('出題時間（秒）')).not.toBeInTheDocument();

  fireEvent.change(screen.getByRole('combobox', { name: '題目類型' }), { target: { value: 'all' } });
  fireEvent.click(screen.getByRole('button', { name: '核准並發布' }));
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('1 道延伸題'));
  expect(await within(extensionCard).findByText('已發布')).toBeInTheDocument();
});
