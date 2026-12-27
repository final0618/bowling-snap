"use strict";

(function(){
  var DB_NAME="bowling-snap-history", LIMIT=3;
  var dbPromise, athletes=[], records=[], selected=new Set(), saving=false;
  var listUrls=[], comparisonUrls=[];
  var momentLabels={back:"後擺",slide:"滑步",release:"出手",follow:"跟隨"};

  function openDatabase(){
    if(dbPromise) return dbPromise;
    dbPromise=new Promise(function(resolve,reject){
      if(!window.indexedDB){ reject(new Error("此瀏覽器不支援本機資料儲存。")); return; }
      var request=indexedDB.open(DB_NAME,1);
      request.onupgradeneeded=function(){
        var db=request.result;
        db.createObjectStore("athletes",{keyPath:"id",autoIncrement:true});
        var store=db.createObjectStore("analyses",{keyPath:"id",autoIncrement:true});
        store.createIndex("athleteId","athleteId",{unique:false});
      };
      request.onsuccess=function(){
        var db=request.result;
        db.onversionchange=function(){ db.close(); dbPromise=null; };
        resolve(db);
      };
      request.onerror=function(){ reject(request.error || new Error("無法開啟資料庫。")); };
      request.onblocked=function(){ reject(new Error("資料庫被其他分頁佔用，請關閉其他分頁後重試。")); };
    }).catch(function(error){ dbPromise=null; throw error; });
    return dbPromise;
  }

  function transaction(db,stores,mode,work){
    return new Promise(function(resolve,reject){
      var tx=db.transaction(stores,mode), result, failure;
      tx.oncomplete=function(){ resolve(result); };
      tx.onabort=function(){ reject(failure || tx.error || new Error("資料儲存交易已取消。")); };
      tx.onerror=function(){};
      function fail(error){ failure=error; tx.abort(); }
      try{ work(tx,function(value){ result=value; },fail); }
      catch(error){ fail(error); }
    });
  }

  function message(error){
    if(error && error.name==="QuotaExceededError") return "瀏覽器儲存空間不足，請先刪除舊紀錄或釋出空間。";
    return (error && error.message) || "發生未知錯誤，請再試一次。";
  }
  function report(error){ $("historyStatus").textContent=message(error); }
  function revoke(urls){ urls.forEach(function(url){ URL.revokeObjectURL(url); }); urls.length=0; }
  function imageUrl(blob,urls){ var url=URL.createObjectURL(blob); urls.push(url); return url; }
  function athleteName(id){
    var athlete=athletes.find(function(item){ return item.id===id; });
    return athlete ? athlete.name : "已刪除的選手";
  }
  function dateText(value){ return new Date(value).toLocaleString("zh-TW"); }
  function handText(hand){ return hand==="right"?"右手":"左手"; }
  function setStatus(text){ $("historyStatus").textContent=text; }

  function refresh(){
    return openDatabase().then(function(db){
      return transaction(db,["athletes","analyses"],"readonly",function(tx,done){
        var a=tx.objectStore("athletes").getAll();
        var r=tx.objectStore("analyses").getAll();
        r.onsuccess=function(){
          done({athletes:a.result,records:r.result});
        };
      });
    }).then(function(data){
      athletes=data.athletes.sort(function(x,y){ return x.id-y.id; });
      records=data.records.sort(function(x,y){ return y.createdAt-x.createdAt || y.id-x.id; });
      renderAthletes(); renderList();
    });
  }

  function renderAthletes(){
    var history=$("athleteSelect"), save=$("saveAthlete");
    var oldHistory=history.value,oldSave=save.value;
    var options=athletes.length
      ? athletes.map(function(a){ return "<option value='"+a.id+"'>"+esc(a.name)+"</option>"; }).join("")
      : "<option value=''>請先建立選手</option>";
    history.innerHTML=options;
    save.innerHTML="<option value=''>請選擇選手</option>"+(athletes.length?options:"");
    if(athletes.some(function(a){return String(a.id)===oldHistory;})) history.value=oldHistory;
    if(athletes.some(function(a){return String(a.id)===oldSave;})) save.value=oldSave;
    else save.value="";
    $("renameAthleteBtn").disabled=!athletes.length;
    $("deleteAthleteBtn").disabled=!athletes.length;
    $("saveAnalysisBtn").disabled=!athletes.length || saving;
  }
  function renderList(){
    revoke(listUrls);
    var id=Number($("athleteSelect").value);
    var items=records.filter(function(record){ return record.athleteId===id; });
    if(!athletes.length){ $("historyList").innerHTML="<p>尚未建立選手。</p>"; return; }
    if(!items.length){ $("historyList").innerHTML="<p>此選手尚無分析紀錄（0 / 3）。</p>"; return; }
    $("historyList").innerHTML="<p>此選手有 "+items.length+" / 3 筆紀錄。可切換選手繼續勾選比較。</p>"+
      items.map(function(record){
        var images=MOMENT_KEYS.map(function(key){
          return "<figure><img src='"+imageUrl(record.snapshots[key],listUrls)+"' alt='"+esc(momentLabels[key])+"截圖'><figcaption>"+
            esc(momentLabels[key])+" · "+fmt(record.moments[key].time,2)+" 秒"+
            (record.moments[key].manual?"（手動校正）":"")+
            (record.moments[key].estimated?"（估計）":"")+"</figcaption></figure>";
        }).join("");
        return "<article class='history-item'><h3>"+esc(record.name)+"</h3>"+
          "<p>"+esc(dateText(record.createdAt))+" · "+handText(record.hand)+" · 辨識信心 "+record.confidence.score+" 分</p>"+
          "<p>機位："+esc(record.camera || "未填寫")+" · "+esc(record.advice || record.priority)+"</p>"+
          "<label><input type='checkbox' data-history-select='"+record.id+"'"+(selected.has(record.id)?" checked":"")+"> 加入比較</label>"+
          " <button type='button' class='btn secondary' data-history-delete='"+record.id+"'>刪除此筆</button>"+
          "<details><summary>查看四個關鍵時機截圖</summary><div class='history-snaps'>"+images+"</div></details></article>";
      }).join("");
  }
  function clearComparison(){
    selected.clear(); revoke(comparisonUrls);
    $("historyComparison").innerHTML=""; renderList();
  }

  $("athleteSelect").addEventListener("change",function(){
    $("saveAthlete").value=this.value;
    renderList();
  });
  function enteredAthleteName(){
    var input=$("athleteName"), name=input.value.trim();
    if(!name || name.length>50){
      setStatus("請輸入選手名稱，最多 50 字。"); input.focus(); return null;
    }
    return name;
  }
  $("addAthleteBtn").addEventListener("click",function(){
    var name=enteredAthleteName();
    if(name===null) return;
    var button=this; button.disabled=true;
    openDatabase().then(function(db){
      return transaction(db,["athletes"],"readwrite",function(tx,done){
        var request=tx.objectStore("athletes").add({name:name,createdAt:Date.now()});
        request.onsuccess=function(){ done(request.result); };
      });
    }).then(function(id){
      return refresh().then(function(){ $("athleteSelect").value=String(id); $("saveAthlete").value=String(id); $("athleteName").value=""; renderList(); setStatus("已新增選手「"+name+"」。"); });
    }).catch(report).then(function(){ button.disabled=false; });
  });
  $("athleteName").addEventListener("keydown",function(event){
    if(event.key==="Enter"){ event.preventDefault(); $("addAthleteBtn").click(); }
  });
  $("renameAthleteBtn").addEventListener("click",function(){
    var id=Number($("athleteSelect").value), athlete=athletes.find(function(a){return a.id===id;});
    if(!athlete) return;
    var name=enteredAthleteName();
    if(name===null) return;
    openDatabase().then(function(db){
      return transaction(db,["athletes"],"readwrite",function(tx,done,fail){
        var store=tx.objectStore("athletes"), request=store.get(id);
        request.onsuccess=function(){
          if(!request.result){ fail(new Error("選手已不存在，請重新整理。")); return; }
          request.result.name=name; store.put(request.result);
        };
      });
    }).then(function(){ clearComparison(); return refresh(); }).then(function(){ $("athleteName").value=""; setStatus("選手名稱已更新為「"+name+"」。"); }).catch(report);
  });
  $("deleteAthleteBtn").addEventListener("click",function(){
    var id=Number($("athleteSelect").value), athlete=athletes.find(function(a){return a.id===id;});
    if(!athlete) return;
    var keys=records.filter(function(r){return r.athleteId===id;}).map(function(r){return r.id;});
    var count=keys.length;
    if(!window.confirm("刪除選手「"+athlete.name+"」及其全部 "+count+" 筆紀錄？此操作無法復原。")) return;
    openDatabase().then(function(db){
      return transaction(db,["athletes","analyses"],"readwrite",function(tx,done,fail){
        var store=tx.objectStore("analyses"), request=store.index("athleteId").getAllKeys(IDBKeyRange.only(id));
        request.onsuccess=function(){
          if(request.result.length!==count || request.result.some(function(key){return keys.indexOf(key)<0;})){
            fail(new Error("此選手的紀錄已在其他分頁變更，請重新整理後再刪除。")); return;
          }
          request.result.forEach(function(key){ store.delete(key); });
          tx.objectStore("athletes").delete(id);
        };
      });
    }).then(function(){ clearComparison(); return refresh(); }).then(function(){ setStatus("選手及其紀錄已刪除。"); }).catch(report);
  });
  $("historyList").addEventListener("change",function(event){
    var checkbox=event.target.closest("[data-history-select]");
    if(!checkbox) return;
    var id=Number(checkbox.getAttribute("data-history-select"));
    if(checkbox.checked && selected.size>=3){ checkbox.checked=false; setStatus("最多選擇 3 筆比較。"); return; }
    if(checkbox.checked) selected.add(id); else selected.delete(id);
    setStatus("已選擇 "+selected.size+" 筆。");
  });
  $("historyList").addEventListener("click",function(event){
    var button=event.target.closest("[data-history-delete]");
    if(!button) return;
    var id=Number(button.getAttribute("data-history-delete"));
    if(!window.confirm("確定刪除這筆分析紀錄？此操作無法復原。")) return;
    openDatabase().then(function(db){
      return transaction(db,["analyses"],"readwrite",function(tx){ tx.objectStore("analyses").delete(id); });
    }).then(function(){ clearComparison(); return refresh(); }).then(function(){ setStatus("紀錄已刪除。"); }).catch(report);
  });
  $("clearComparisonBtn").addEventListener("click",function(){ clearComparison(); setStatus("已清除選取。"); });

  function captureRecord(athleteId,name,camera){
    var token=state.snapshotToken, file=state.file, snapshot=state.snapshotPromise;
    if(!file || !state.moments || !snapshot || state.analyzing) return Promise.reject(new Error("請先完成影片分析。"));
    return snapshot.then(function(){
      if(token!==state.snapshotToken || file!==state.file || state.analyzing)
        throw new Error("分析或關鍵時機已變更，請等待截圖完成後再保存。");
      var moments={};
      MOMENT_KEYS.forEach(function(key){
        var idx=state.moments[key], metric=state.metrics[idx];
        var angleMissing=keypointsMissing(idx,[LM.L_SH,LM.R_SH,LM.L_HIP,LM.R_HIP]);
        var hipMissing=keypointsMissing(idx,[LM.L_HIP,LM.R_HIP,metric.supportIdx]);
        moments[key]={
          index:idx,time:state.frames[idx].t,manual:state.manual[key]!=null,
          estimated:isEstimatedMoment(key),shoulder:angleMissing?null:metric.shA,
          hip:angleMissing?null:metric.hipA,separation:angleMissing?null:metric.sep,
          tilt:angleMissing?null:metric.tilt,offset:hipMissing?null:metric.comOffsetPx
        };
      });
      var record={
        schemaVersion:1,athleteId:athleteId,createdAt:Date.now(),name:name || file.name,
        camera:camera,video:{name:file.name,duration:state.duration,width:state.videoW,height:state.videoH},
        hand:state.hand,handChoice:state.handChoice,confidence:state.confidence,
        diagnostics:state.diagnostics,judgmentConfidence:state.judgmentConf,
        autoMoments:state.autoMoments,manual:state.manual,moments:moments,
        frames:state.frames,priority:$("priorityBox").textContent.trim(),
        advice:$("simpleAdvice").textContent.trim(),
        findings:$("findings").textContent.trim()
      };
      record=JSON.parse(JSON.stringify(record));
      return Promise.all(MOMENT_KEYS.map(function(key){
        var canvas=$("snap-"+key);
        if(!canvas) throw new Error("找不到關鍵時機截圖，請重新分析。");
        return canvasBlob(canvas,"image/png").then(function(blob){
          if(!blob) throw new Error("截圖產生失敗，請重新嘗試。");
          return [key,blob];
        });
      })).then(function(images){
        if(token!==state.snapshotToken || file!==state.file || state.analyzing)
          throw new Error("分析或關鍵時機已變更，請重新保存。");
        record.snapshots={}; images.forEach(function(pair){record.snapshots[pair[0]]=pair[1];});
        return record;
      });
    });
  }
  $("saveAnalysisBtn").addEventListener("click",function(){
    var button=this, id=Number($("saveAthlete").value);
    var name=$("saveName").value.trim(), camera=$("saveCamera").value.trim();
    if(!id){ $("saveHistoryStatus").textContent="請先建立並選擇選手。"; return; }
    var existing=records.filter(function(r){return r.athleteId===id;})
      .sort(function(a,b){return a.createdAt-b.createdAt || a.id-b.id;});
    var replaceId=null;
    if(existing.length>=LIMIT){
      if(!window.confirm("此選手已有 3 筆紀錄。要以本次分析取代最舊的「"+existing[0].name+"」（"+dateText(existing[0].createdAt)+"）嗎？")) return;
      replaceId=existing[0].id;
    }
    saving=true; button.disabled=true; $("saveHistoryStatus").textContent="正在準備截圖並保存…";
    captureRecord(id,name,camera).then(function(record){
      return openDatabase().then(function(db){
        return transaction(db,["athletes","analyses"],"readwrite",function(tx,done,fail){
          var person=tx.objectStore("athletes").get(id);
          var store=tx.objectStore("analyses"), request=store.index("athleteId").getAll(IDBKeyRange.only(id));
          request.onsuccess=function(){
            try{
              if(!person.result){ fail(new Error("選手已不存在，請重新選擇。")); return; }
              var current=request.result.sort(function(a,b){return a.createdAt-b.createdAt || a.id-b.id;});
              if(replaceId!==null){
                if(current.length!==LIMIT || current[0].id!==replaceId){
                  fail(new Error("紀錄已在其他分頁變更，請重新確認後再保存。")); return;
                }
                store.delete(replaceId);
              }else if(current.length>=LIMIT){
                fail(new Error("此選手的紀錄已達上限，請重新確認後再保存。")); return;
              }
              store.add(record);
            }catch(error){ fail(error); }
          };
        });
      });
    }).then(function(){
      clearComparison(); return refresh();
    }).then(function(){
      $("athleteSelect").value=String(id); $("saveAthlete").value=String(id); renderList();
      $("saveHistoryStatus").textContent="已保存分析。"; setStatus("已保存分析。");
    }).catch(function(error){ $("saveHistoryStatus").textContent=message(error); })
      .then(function(){ saving=false; button.disabled=!athletes.length; });
  });

  $("compareHistoryBtn").addEventListener("click",function(){
    var chosen=records.filter(function(r){return selected.has(r.id);})
      .sort(function(a,b){return a.createdAt-b.createdAt || a.id-b.id;});
    if(chosen.length<2){ setStatus("請先勾選 2–3 筆紀錄；可切換選手後繼續勾選。"); return; }
    revoke(comparisonUrls);
    var headers=chosen.map(function(r){
      return "<th>"+esc(athleteName(r.athleteId))+"<br>"+esc(r.name)+"<br>"+esc(dateText(r.createdAt))+"</th>";
    }).join("");
    function row(label,value){
      return "<tr><th>"+label+"</th>"+chosen.map(function(r){return "<td>"+value(r)+"</td>";}).join("")+"</tr>";
    }
    var rows=row("出手手",function(r){return handText(r.hand);})+
      row("拍攝機位",function(r){return esc(r.camera || "未填寫");})+
      row("辨識信心",function(r){return r.confidence.score+" 分";})+
      row("練習建議",function(r){return esc(r.advice || r.priority);});
    MOMENT_KEYS.forEach(function(key){
      rows+=row(esc(momentLabels[key]),function(r){
        var m=r.moments[key];
        return fmt(m.time,2)+" 秒"+(m.manual?"（手動）":"")+(m.estimated?"（估計）":"")+
          "<br>肩／髖 "+fmtSigned(m.shoulder)+"° / "+fmtSigned(m.hip)+"°"+
          "<br>畫面分離 "+fmt(m.separation)+"°"+
          "<br>側傾 "+fmtSigned(m.tilt)+"°；偏移 "+fmtSigned(m.offset,0)+" px"+
          "<br><img style='width:100%;min-width:180px;margin-top:8px' src='"+imageUrl(r.snapshots[key],comparisonUrls)+"' alt='"+esc(momentLabels[key])+"截圖'>";
      });
    });
    var differentPeople=new Set(chosen.map(function(r){return r.athleteId;})).size>1;
    $("historyComparison").innerHTML="<h3>紀錄比較</h3><p class='small-note'>"+
      (differentPeople?"包含不同選手：僅供並排參考，不代表個人進步或退步。":"同一選手的歷史紀錄：數值變化不等於確定進步。")+
      "拍攝機位、鏡頭、出手手或辨識信心不同時不宜直接比較；肩髖為 2D 畫面角度，偏移也未經距離校正。估計資料請謹慎判讀。</p>"+
      "<div class='history-table-wrap'><table class='history-table'><thead><tr><th>項目</th>"+headers+"</tr></thead><tbody>"+rows+"</tbody></table></div>";
    setStatus("已顯示 "+chosen.length+" 筆比較。");
  });

  refresh().catch(function(error){ report(error); $("saveHistoryStatus").textContent=message(error); });
})();
