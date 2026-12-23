self.onmessage=({data:{schedule,date,options}})=>{
 try{
  self.postMessage({result:ScheduleEngine.optimize(schedule,date,options)});
 }catch(error){
  self.postMessage({error:error.message||String(error)});
 }
};
