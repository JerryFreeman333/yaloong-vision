import React,{useEffect,useReducer,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {ArrowDownToLine,ArrowLeft,ArrowRight,Check,ClipboardCheck,Frame,Layers,LockKeyhole,PlugZap,RotateCcw,Settings2,X} from 'lucide-react';
import '@fontsource/barlow-condensed/latin-700.css';
import {GalleryReturn} from './gallery-return.jsx';
import {Drawing} from './course-controls.jsx';
import {WHOLE_CHAPTERS} from './whole-course-content.js';
import {STORAGE_KEY,applyProgress,canFinish,canOpenChapter,downloadCourseReport,downloadDraft,identity,isFinished,matchesCatalog,newCourse,nextChapter,parseCourse,readCourse,recoveryNotice,saveCourse,signCourse} from './whole-course-state.js';
import {buildProcessCatalog} from './process-catalog.js';
import {WholeWorkcell} from './whole-workcell.jsx';
import './whole-course.css';

const chapters = WHOLE_CHAPTERS;
const icons = {frame:Frame,legs:Settings2,mount:Layers,battery:PlugZap};

function route(course) {
  const [,name,id] = location.hash.match(/^#(chapter|final)(?:\/([^/]+))?$/) || [];
  if (name === 'final' && canFinish(course)) return 'final';
  if (name === 'chapter' && canOpenChapter(course,id)) return id;
  return nextChapter(course) ?? 'final';
}
function navigate(id) {
  location.hash = id === 'final' ? 'final' : 'chapter/' + id;
}

function NewOrder({course,onClose,onStart}) {
  const dialog = useRef(null);
  useEffect(()=>{
    const el = dialog.current;
    el.showModal();
    return ()=>el.close();
  },[]);
  return <dialog ref={dialog} className="wc-dialog wc-new-order" aria-labelledby="wc-new-title" onCancel={e=>{e.preventDefault();onClose();}}>
    <header><h2 id="wc-new-title">从头装配这台机器狗？</h2><button aria-label="取消" onClick={onClose}><X size={16}/></button></header>
    <p>新工单会替换本机的整机装配记录，从第一根底梁重新开始。</p>
    <div className="wc-buttons">{isFinished(course)&&<button onClick={()=>downloadCourseReport(course)}>下载本次记录</button>}
      <button onClick={onClose} autoFocus>保留当前工单</button><button className="wc-primary" onClick={onStart}>开始新工单</button></div>
  </dialog>;
}

function ChapterNav({course,active}) {
  return <nav className="build-path" aria-label="整机装配顺序">{chapters.map((chapter,index)=>{
    const Icon = icons[chapter.id];
    const available = canOpenChapter(course,chapter.id);
    const finished = available && course.chapters[chapter.id].complete;
    return <button key={chapter.id} disabled={!available} aria-current={active===chapter.id?'step':undefined}
      title={!available?'完成前一章后开放':undefined} onClick={()=>navigate(chapter.id)}>
      <Icon size={19}/><span>{index+1}. {chapter.title}</span>
      {finished?<Check size={15} aria-label="已完成"/>:!available?<LockKeyhole size={13} aria-label="待解锁"/>:null}
    </button>;
  })}</nav>;
}

function Final({course,onSign}) {
  const [name,setName] = useState(course.student);
  const signed = isFinished(course);
  return <section className="wc-final build-final">
    <div className="build-final-heading"><ClipboardCheck size={25}/><h1>整机装配记录</h1></div>
    <p>四条腿与提手已固定，电池已推入导槽并锁合。</p>
    <div className="wc-delivery-grid">{chapters.map(c=><button key={c.id} onClick={()=>navigate(c.id)}>
      {c.title}<b>{c.steps} 道工序 · 已提交 {course.chapters[c.id].history.length} 次操作</b>
    </button>)}</div>
    {signed?<><p>{course.student||'本机学员'} · {new Date(course.signedAt).toLocaleString('zh-CN')}</p>
      <button className="wc-primary" onClick={()=>downloadCourseReport(course)}><ArrowDownToLine size={16}/>下载装配记录</button></>:
      <><label className="wc-signature">装配人<input value={name} maxLength={80} onChange={e=>setName(e.target.value)} placeholder="姓名或学号（选填）"/></label>
        <button className="wc-primary" onClick={()=>onSign(name)}>签署装配记录 <Check size={16}/></button></>}
  </section>;
}

function App() {
  const [course,setCourse] = useState(()=>readCourse() || newCourse());
  const [active,setActive] = useState(()=>route(course));
  const [,refresh] = useReducer(n=>n+1,0);
  const [drawing,setDrawing] = useState(null);
  const [resetting,setResetting] = useState(false);
  const [warning,setWarning] = useState(recoveryNotice);
  const current = useRef(course), input = useRef(null), generation = useRef(0);
  const [scene,setScene] = useState(0);
  const chapter = chapters.find(c=>c.id===active);
  const index = chapters.indexOf(chapter);
  const historyLength = chapters.reduce((sum,c)=>sum+course.chapters[c.id].history.length,0);

  useEffect(()=>{
    function sync() {
      const next = route(course);
      setActive(next);
      setDrawing(null);
      const wanted = next==='final'?'#final':'#chapter/' + next;
      if (location.hash && location.hash !== wanted) history.replaceState(history.state,'',wanted);
    }
    sync();
    window.addEventListener('hashchange',sync);
    return ()=>window.removeEventListener('hashchange',sync);
  },[course]);

  function replaceCourse(next, message) {
    // Invalidate messages from a detached simulator even before React paints its replacement.
    current.current = next;
    setScene(++generation.current);
    setCourse(next);
    setActive(route(next));
    setWarning(message);
    setResetting(false);
    setDrawing(null);
  }

  useEffect(()=>{
    function sync(event) {
      if (event.type === 'storage' && event.key !== STORAGE_KEY && event.key !== null) return;
      const latest = readCourse();
      if (latest && identity(latest) !== identity(current.current)) {
        replaceCourse(latest,'已接续其他标签页的装配进度。');
      } else if (!latest && event.type === 'storage' && !event.newValue && current.current.revision > 0) {
        replaceCourse(newCourse(),'本机工单已清除。');
      }
    }
    window.addEventListener('storage',sync);
    window.addEventListener('pageshow',sync);
    sync({type:'open'});
    return ()=>{
      window.removeEventListener('storage',sync);
      window.removeEventListener('pageshow',sync);
    };
  },[]);

  function write(change, replacement = null) {
    function commit() {
      if (scene !== generation.current) return;
      const previous = current.current;
      const stored = readCourse();
      if (stored && identity(stored) !== identity(previous)) {
        replaceCourse(stored,'已接续其他标签页的装配进度。请在当前工位继续操作。');
        return;
      }
      const next = replacement || previous;
      if (!change(next)) return;
      const saved = saveCourse(next, replacement ? previous : null);
      if (!saved && !recoveryNotice()) {
        const latest = readCourse();
        if (latest) replaceCourse(latest,'已接续最新工单。');
        return;
      }
      if (replacement) replaceCourse(next,recoveryNotice());
      else {
        setWarning(recoveryNotice());
        refresh();
      }
    }
    if (navigator.locks) {
      // The check and write must have a single owner even when two tabs finish an animation together.
      navigator.locks.request(STORAGE_KEY,commit).catch(error=>{
        if (error.name === 'SecurityError') commit();
        else setWarning('浏览器无法锁定工单，请刷新后重试。');
      });
    } else commit();
  }

  function startFresh() {
    write(()=>true,newCourse());
  }
  async function importDraft(event) {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    let draft;
    try {
      if (file.size <= 300_000) draft = parseCourse(await file.text());
    } catch { /* The same message covers unreadable files. */ }
    if (!draft) {
      setWarning('无法读取整机进度草稿，请选择由本课程下载的 JSON 文件。');
      return;
    }
    // Validate every saved operation against this release before replacing a usable order.
    try {
      const assets = await Promise.all(['assembly','procedures','fasteners'].map(async name=>{
        const response = await fetch('./assets/'+name+'.json');
        if (!response.ok) throw new Error('catalog');
        return response.json();
      }));
      if (!matchesCatalog(draft,buildProcessCatalog(...assets))) {
        setWarning('草稿中的零件或工序与当前课程不符。当前工单已保留。');
        return;
      }
    } catch {
      setWarning('工艺资料读取失败，无法核对草稿。请重新导入。');
      return;
    }
    if (historyLength && !window.confirm('用所选草稿替换当前整机装配进度？')) return;
    if (draft.id === course.id) draft.revision = Math.max(draft.revision,course.revision);
    write(()=>true,draft);
  }

  return <><header className="wc-header build-header"><GalleryReturn brandClass="wc-logo"/>
    <span className="wc-product">机器狗整机装配</span><a href="./simulator.html?feature=assembly"><ArrowLeft size={15}/>返回仿真</a></header>
    <main className="wc-main build-main">
      <ChapterNav course={course} active={active}/>
      {warning&&<p role="status" className="wc-notice">{warning}</p>}
      {chapter?<WholeWorkcell key={course.id+'-'+chapter.id+'-'+scene} chapter={chapter} saved={course.chapters[chapter.id]}
        onDrawing={setDrawing} nextChapter={chapters[index+1]}
        subsequentWork={chapters.slice(index+1).some(c=>course.chapters[c.id].history.length>0)}
        onNext={()=>navigate(chapters[index+1]?.id ?? 'final')}
        onProgress={m=>{if(m.cause !== 'init') write(c=>applyProgress(c,chapter.id,m.history,m.complete));}}/>:
        <Final course={course} onSign={name=>write(c=>signCourse(c,name))}/>}
      <footer className="build-footer">
        <div><a href="./stations.html">单项工位 <ArrowRight size={13}/></a><a href="./knee.html">膝关节专项练习与考核 <ArrowRight size={13}/></a></div>
        <div className="build-draft-actions">
          {(historyLength>0||recoveryNotice())&&<button onClick={()=>downloadDraft(course)}>下载进度草稿</button>}
          <button onClick={()=>input.current.click()}>导入进度草稿</button>
          <input type="file" ref={input} accept=".json,application/json" hidden onChange={importDraft}/>
          {historyLength>0&&<button onClick={()=>setResetting(true)}><RotateCcw size={13}/>从头装配</button>}
        </div>
      </footer>
    </main>
    {resetting&&<NewOrder course={course} onClose={()=>setResetting(false)} onStart={startFresh}/>}
    {drawing!==null&&<Drawing initial={drawing.page} step={drawing.step} pages={chapter.pages} onClose={()=>setDrawing(null)}/>}
  </>;
}
createRoot(document.getElementById('root')).render(<App/>);
